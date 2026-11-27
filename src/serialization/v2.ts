import { PathReference } from '../path-reference';
import { ascii85 } from '../ascii85';
import { PartialArray } from '../partial-array';

export type V2SerializedPrimitive = string|number|boolean;
export type V2SerializedDate = { '.type': 'date'; '.val': string }
export type V2SerializedBinary = { '.type': 'binary'; '.val': string };
export type V2SerializedReference = { '.type': 'reference'; '.val': string };
export type V2SerializedRegExp = { '.type': 'regexp'; '.val': string|{ pattern: string; flags: string } };
export type V2SerializedPartialArray = { '.type': 'array'; [index: string]: any };
export type V2SerializedBigInt = { '.type': 'bigint'; '.val': string };
export type V2SerializedObject = { [key: string]: V2SerializedValue };
export type V2SerializedArray = V2SerializedValue[];
export type V2SerializedValue = V2SerializedPrimitive|V2SerializedDate|V2SerializedBinary|V2SerializedReference|V2SerializedRegExp|V2SerializedPartialArray|V2SerializedBigInt|V2SerializedObject|V2SerializedArray;

/**
 * Options for the async (de)serialization functions
 */
export interface V2AsyncOptions {
    /**
     * Amount of values to process before yielding to the event loop. Default is `1000`
     */
    batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 1000;

/**
 * Yields control back to the event loop, allowing pending I/O and timers to run.
 * Uses `setImmediate` when available (Node.js), falls back to `setTimeout`
 */
const yieldToEventLoop = () => new Promise<void>(resolve => {
    typeof setImmediate === 'function' ? setImmediate(resolve) : setTimeout(resolve, 0);
});

/**
 * Runs a (de)serialization generator to completion synchronously, ignoring any yields
 */
const runSync = <T>(generator: Generator<void, T>): T => {
    let result = generator.next();
    while (!result.done) { result = generator.next(); }
    return result.value;
};

/**
 * Runs a (de)serialization generator to completion, yielding to the event loop each time the generator yields
 */
const runAsync = async <T>(generator: Generator<void, T>): Promise<T> => {
    let result = generator.next();
    while (!result.done) {
        await yieldToEventLoop();
        result = generator.next();
    }
    return result.value;
};

/**
 * Pending work item: `val` must be processed and its result stored in `target[key]`
 */
type Task = { val: any; target: any; key: string | number };

/**
 * Determines whether a value can be stored as-is, without (de)serializing
 */
const isPrimitive = (val: any) => (typeof val !== 'object' || val === null) && typeof val !== 'bigint';

/**
 * Iterative (non-recursive) serialization of a value. Yields after every `batchSize` processed values
 * so the caller can decide to give the event loop a chance to run.
 */
function* serializeIterator(obj: any, batchSize: number): Generator<void, V2SerializedValue> {
    const root: { value?: V2SerializedValue } = {};
    const stack: Task[] = [{ val: obj, target: root, key: 'value' }];
    let count = 0;

    // Queues child value for processing, or stores it directly if no processing is needed.
    // Always assigns target[key] immediately so property order of the copy matches the source
    const addChild = (val: any, target: any, key: string | number) => {
        if (isPrimitive(val)) {
            target[key] = val;
        }
        else {
            target[key] = undefined; // Placeholder to preserve property order
            stack.push({ val, target, key });
        }
    };

    while (stack.length > 0) {
        const { val, target, key } = stack.pop() as Task;
        if (typeof val === 'bigint') {
            // serialize bigint to string
            target[key] = <V2SerializedBigInt> {
                '.type': 'bigint',
                '.val': val.toString(),
            };
        }
        else if (val instanceof Date) {
            // serialize date to UTC string
            target[key] = <V2SerializedDate> {
                '.type': 'date',
                '.val': val.toISOString(),
            };
        }
        else if (val instanceof ArrayBuffer) {
            // Serialize binary data with ascii85
            target[key] = <V2SerializedBinary> {
                '.type': 'binary',
                '.val': ascii85.encode(val),
            };
        }
        else if (val instanceof PathReference) {
            target[key] = <V2SerializedReference> {
                '.type': 'reference',
                '.val': val.path,
            };
        }
        else if (val instanceof RegExp) {
            // Queries using the 'matches' filter with a regular expression can now also be used on remote db's
            target[key] = <V2SerializedRegExp> {
                '.type': 'regexp',
                '.val': `/${val.source}/${val.flags}`,
            };
        }
        else if (typeof val === 'object' && val !== null) {
            if (val instanceof Array) {
                const copy: V2SerializedArray = [];
                target[key] = copy;
                for (let i = 0; i < val.length; i++) {
                    addChild(val[i], copy, i);
                    if (++count >= batchSize) { count = 0; yield; }
                }
            }
            else {
                const copy: V2SerializedObject = {};
                target[key] = copy;
                if (val instanceof PartialArray) {
                    // Mark the object as partial ("sparse") array
                    (copy as V2SerializedPartialArray)['.type'] = 'array';
                }
                for (const prop in val) {
                    addChild(val[prop], copy, prop);
                    if (++count >= batchSize) { count = 0; yield; }
                }
            }
        }
        else {
            // Primitive value. Don't serialize
            target[key] = <V2SerializedPrimitive>val;
        }
        if (++count >= batchSize) { count = 0; yield; }
    }

    const serialized = root.value as V2SerializedValue;
    if (serialized !== null && typeof serialized === 'object' && 'val' in serialized && Object.keys(serialized).length === 1) {
        // acebase-core v1.14.1 made the 'map' property optional.
        // This v2 serialized object might be confused with a v1 without mappings, because it only has a "val" property
        // To prevent this, mark the serialized object with version 2
        serialized['.version'] = 2;
    }
    return serialized;
}

/**
 * Deserializes a value with a `.type` property that has no children (bigint, date, binary, reference, regexp)
 */
const deserializeTypedValue = (data: any, dataType: string): any => {
    if (dataType === 'bigint') {
        const val = (data as V2SerializedBigInt)['.val'];
        return BigInt(val);
    }
    else if (dataType === 'date') {
        // Date was serialized as a string (UTC)
        const val = (data as V2SerializedDate)['.val'];
        return new Date(val);
    }
    else if (dataType === 'binary') {
        // ascii85 encoded binary data
        const val = (data as V2SerializedBinary)['.val'];
        return ascii85.decode(val);
    }
    else if (dataType === 'reference') {
        const val = (data as V2SerializedReference)['.val'];
        return new PathReference(val);
    }
    else if (dataType === 'regexp') {
        const val = (data as V2SerializedRegExp)['.val'];
        if (typeof val === 'string') {
            // serialized as '/(pattern)/flags'
            const match = /^\/(.*)\/([a-z]+)$/.exec(val);
            if (!match) {
                throw new Error(`Unable to deserialize regexp with invalid pattern "${val}"`);
            }
            return new RegExp(match[1], match[2]);
        }
        // serialized as object with pattern & flags properties
        return new RegExp(val.pattern, val.flags);
    }
    throw new Error(`Unknown data type "${data['.type']}" in serialized value`);
};

/**
 * Iterative (non-recursive) deserialization of a value. Yields after every `batchSize` processed values
 * so the caller can decide to give the event loop a chance to run.
 */
function* deserializeIterator(data: V2SerializedValue, batchSize: number): Generator<void, any> {
    const root: { value?: any } = {};
    const stack: Task[] = [{ val: data, target: root, key: 'value' }];
    let count = 0;

    // Queues child value for processing, or stores it directly if no processing is needed.
    // Always assigns target[key] immediately so property order of the copy matches the source
    const addChild = (val: any, target: any, key: string | number) => {
        if (typeof val !== 'object' || val === null) {
            target[key] = val;
        }
        else {
            target[key] = undefined; // Placeholder to preserve property order
            stack.push({ val, target, key });
        }
    };

    while (stack.length > 0) {
        const { val, target, key } = stack.pop() as Task;
        if (typeof val !== 'object' || val === null) {
            // primitive value, not serialized
            target[key] = val;
        }
        else if (typeof val['.type'] === 'undefined') {
            // No type given: this is a plain object or array
            if (val instanceof Array) {
                // Plain array, deserialize items into a copy
                const copy: any[] = [];
                target[key] = copy;
                for (let i = 0; i < val.length; i++) {
                    addChild(val[i], copy, i);
                    if (++count >= batchSize) { count = 0; yield; }
                }
            }
            else {
                // Plain object, deserialize properties into a copy
                const copy = {} as Record<string, any>;
                target[key] = copy;
                for (const prop in val) {
                    addChild(val[prop], copy, prop);
                    if (++count >= batchSize) { count = 0; yield; }
                }
            }
        }
        else if (typeof val['.type'] === 'string') {
            const dataType = val['.type'].toLowerCase();
            if (dataType === 'array') {
                // partial ("sparse") array, deserialize children into a PartialArray
                const copy = new PartialArray();
                target[key] = copy;
                for (const index in val) {
                    if (index === '.type') { continue; }
                    addChild(val[index], copy, index);
                    if (++count >= batchSize) { count = 0; yield; }
                }
            }
            else {
                target[key] = deserializeTypedValue(val, dataType);
            }
        }
        else {
            throw new Error(`Unknown data type "${val['.type']}" in serialized value`);
        }
        if (++count >= batchSize) { count = 0; yield; }
    }
    return root.value;
}

/**
 * New serialization method using inline `.type` and `.val` properties
 * @param obj
 * @returns
 */
export const serialize2 = (obj: any): V2SerializedValue => {
    return runSync(serializeIterator(obj, Infinity));
};

/**
 * Async version of `serialize2`, periodically yields to the event loop so serializing large objects does not block it.
 * NOTE: do not modify `obj` while serialization is in progress
 * @param obj
 * @param options
 * @returns
 */
export const serialize2Async = (obj: any, options?: V2AsyncOptions): Promise<V2SerializedValue> => {
    return runAsync(serializeIterator(obj, options?.batchSize ?? DEFAULT_BATCH_SIZE));
};

/**
 * New deserialization method using inline `.type` and `.val` properties
 * @param obj
 * @returns
 */
export const deserialize2 = (data: V2SerializedValue): any => {
    return runSync(deserializeIterator(data, Infinity));
};

/**
 * Async version of `deserialize2`, periodically yields to the event loop so deserializing large objects does not block it.
 * NOTE: do not modify `data` while deserialization is in progress
 * @param data
 * @param options
 * @returns
 */
export const deserialize2Async = (data: V2SerializedValue, options?: V2AsyncOptions): Promise<any> => {
    return runAsync(deserializeIterator(data, options?.batchSize ?? DEFAULT_BATCH_SIZE));
};
