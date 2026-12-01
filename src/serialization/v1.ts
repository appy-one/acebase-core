import { PathReference } from '../path-reference';
import { assertNotDataSnapshot, getArrayBufferFromTypedArray, hasArrayBuffer } from '../utils';
import { ascii85 } from '../ascii85';
import { PathInfo } from '../path-info';
import { PartialArray } from '../partial-array';
import { DEFAULT_BATCH_SIZE, runAsync, runSync, SerializeAsyncOptions } from './runner';

export type SerializedDataType = 'date'|'binary'|'reference'|'regexp'|'array'|'bigint';
export type SerializedDataMap = { [path: string]: SerializedDataType };
export type SerializedValue =  { map?: SerializedDataType | SerializedDataMap, val: any };

/**
 * Pending work item: `val` must be processed and its result stored in `target[key]`.
 * `parent` links to the task of the containing object, used for circular reference detection
 */
type Task = { val: any; target: any; key: string; path: string; parent: Task | null };

/**
 * Determines whether a value can be copied as-is, without serializing
 */
const isPrimitive = (val: any) => (typeof val !== 'object' || val === null) && typeof val !== 'bigint';

/**
 * Iterative (non-recursive) serialization of a value. Creates a serialized copy of the object (functions are skipped,
 * typed arrays are converted to binary) while collecting type mappings. Yields after every `batchSize` processed values
 * so the caller can decide to give the event loop a chance to run.
 */
function* serializeIterator(obj: any, batchSize: number): Generator<void, SerializedValue> {
    if (hasArrayBuffer(obj)) {
        obj = getArrayBufferFromTypedArray(obj);
    }
    if (obj === null || typeof obj !== 'object' || obj instanceof Date || obj instanceof ArrayBuffer || obj instanceof PathReference || obj instanceof RegExp) {
        // Single value
        const ser = yield* serializeIterator({ value: obj }, batchSize);
        return {
            map: (ser.map as SerializedDataMap)?.value,
            val: ser.val.value,
        };
    }

    const mappings: SerializedDataMap = {};
    const root = { val: undefined as any };
    const stack: Task[] = [{ val: obj, target: root, key: 'val', path: '', parent: null }];
    let count = 0;

    while (stack.length > 0) {
        const task = stack.pop() as Task;
        const { val, target, key, path } = task;
        if (typeof val === 'bigint') {
            target[key] = val.toString();
            mappings[path] = 'bigint';
        }
        else if (val instanceof Date) {
            // serialize date to UTC string
            target[key] = val.toISOString();
            mappings[path] = 'date';
        }
        else if (val instanceof ArrayBuffer) {
            // Serialize binary data with ascii85
            target[key] = ascii85.encode(val);
            mappings[path] = 'binary';
        }
        else if (val instanceof PathReference) {
            target[key] = val.path;
            mappings[path] = 'reference';
        }
        else if (val instanceof RegExp) {
            // Queries using the 'matches' filter with a regular expression can now also be used on remote db's
            target[key] = { pattern: val.source, flags: val.flags };
            mappings[path] = 'regexp';
        }
        else {
            // Object, array or partial array: create a copy and process its children
            assertNotDataSnapshot(val);
            const copy: any = val instanceof Array ? [] : val instanceof PartialArray ? new PartialArray() : {};
            target[key] = copy;
            if (val instanceof PartialArray) {
                mappings[path] = 'array';
            }
            const children: Task[] = [];
            for (const childKey of Object.keys(val)) {
                let childVal = val[childKey];
                if (typeof childVal === 'function') {
                    continue; // skip functions
                }
                if (typeof childVal === 'object' && childVal !== null) {
                    for (let t: Task | null = task; t !== null; t = t.parent) {
                        if (t.val === childVal) {
                            throw new ReferenceError('object contains a circular reference');
                        }
                    }
                    if (hasArrayBuffer(childVal)) {
                        childVal = getArrayBufferFromTypedArray(childVal);
                    }
                }
                if (isPrimitive(childVal)) {
                    copy[childKey] = childVal;
                }
                else {
                    copy[childKey] = undefined; // Placeholder to preserve property order
                    const childPath = path.length === 0 ? childKey : `${path}/${childKey}`;
                    children.push({ val: childVal, target: copy, key: childKey, path: childPath, parent: task });
                }
                if (++count >= batchSize) { count = 0; yield; }
            }
            // Push in reverse order so children are processed in their original order (depth first),
            // which keeps the order of the generated mappings the same as a recursive approach
            for (let i = children.length - 1; i >= 0; i--) {
                stack.push(children[i]);
            }
        }
        if (++count >= batchSize) { count = 0; yield; }
    }

    const serialized: SerializedValue = { val: root.val };
    if (Object.keys(mappings).length > 0) {
        serialized.map = mappings;
    }
    return serialized;
}

const deserializeValue = (type: SerializedDataType, val: any) => {
    if (type === 'date') {
        // Date was serialized as a string (UTC)
        return new Date(val);
    }
    else if (type === 'binary') {
        // ascii85 encoded binary data
        return ascii85.decode(val);
    }
    else if (type === 'reference') {
        return new PathReference(val);
    }
    else if (type === 'regexp') {
        return new RegExp(val.pattern, val.flags);
    }
    else if (type === 'array') {
        return new PartialArray(val);
    }
    else if (type === 'bigint') {
        return BigInt(val);
    }
    return val;
};

/**
 * Deserializes the given data in place by processing its type mappings.
 * Yields after every `batchSize` processed mappings so the caller can decide to give the event loop a chance to run.
 */
function* deserializeIterator(data: SerializedValue, batchSize: number): Generator<void, any> {
    if (data.map === null || typeof data.map === 'undefined') {
        if (typeof data.val === 'undefined') { throw new Error('serialized value must have a val property'); }
        return data.val;
    }
    if (typeof data.map === 'string') {
        // Single value
        return deserializeValue(data.map, data.val);
    }
    let count = 0;
    for (const path of Object.keys(data.map)) {
        const type = (data.map as any)[path];
        const keys = PathInfo.getPathKeys(path);
        let parent = data;
        let key:string|number = 'val';
        let val = data.val;
        keys.forEach(k => {
            key = k;
            parent = val;
            val = val[key]; // If an error occurs here, there's something wrong with the calling code...
        });
        (parent as any)[key] = deserializeValue(type, val);
        if (++count >= batchSize) { count = 0; yield; }
    }
    return data.val;
}

/**
 * Original serialization method using global `map` and `val` properties
 * @param data
 * @returns
 */
export const serialize = (obj: any): SerializedValue => {
    return runSync(serializeIterator(obj, Infinity));
};

/**
 * Async version of `serialize`, periodically yields to the event loop so serializing large objects does not block it.
 * NOTE: do not modify `obj` while serialization is in progress
 * @param obj
 * @param options
 * @returns
 */
export const serializeAsync = (obj: any, options?: SerializeAsyncOptions): Promise<SerializedValue> => {
    return runAsync(serializeIterator(obj, options?.batchSize ?? DEFAULT_BATCH_SIZE));
};

/**
 * Original deserialization method using global `map` and `val` properties
 * @param data
 * @returns
 */
export const deserialize = (data: SerializedValue) => {
    return runSync(deserializeIterator(data, Infinity));
};

/**
 * Async version of `deserialize`, periodically yields to the event loop so deserializing data with many
 * mapped values does not block it. NOTE: like `deserialize`, this deserializes `data` in place. Do not modify `data`
 * while deserialization is in progress
 * @param data
 * @param options
 * @returns
 */
export const deserializeAsync = (data: SerializedValue, options?: SerializeAsyncOptions): Promise<any> => {
    return runAsync(deserializeIterator(data, options?.batchSize ?? DEFAULT_BATCH_SIZE));
};
