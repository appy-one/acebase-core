import { PathReference } from '../path-reference';
import { cloneObject } from '../utils';
import { ascii85 } from '../ascii85';
import { PathInfo } from '../path-info';
import { PartialArray } from '../partial-array';

export type SerializedDataType = 'date'|'binary'|'reference'|'regexp'|'array'|'bigint';
export type SerializedDataMap = { [path: string]: SerializedDataType };
export type SerializedValue =  { map?: SerializedDataType | SerializedDataMap, val: any };

/**
 * Original serialization method using global `map` and `val` properties
 * @param data
 * @returns
 */
export const serialize = (obj: any): SerializedValue => {
    // Recursively find dates and binary data
    if (obj === null || typeof obj !== 'object' || obj instanceof Date || obj instanceof ArrayBuffer || obj instanceof PathReference || obj instanceof RegExp) {
        // Single value
        const ser = serialize({ value: obj });
        return {
            map: (ser.map as SerializedDataMap)?.value,
            val: ser.val.value,
        };
    }
    obj = cloneObject(obj); // Make sure we don't alter the original object
    const process = (obj: any, mappings: SerializedDataMap, prefix: string) => {
        if (obj instanceof PartialArray) {
            mappings[prefix] = 'array';
        }
        Object.keys(obj).forEach(key => {
            const val = obj[key];
            const path = prefix.length === 0 ? key : `${prefix}/${key}`;
            if (typeof val === 'bigint') {
                obj[key] = val.toString();
                mappings[path] = 'bigint';
            }
            else if (val instanceof Date) {
                // serialize date to UTC string
                obj[key] = val.toISOString();
                mappings[path] = 'date';
            }
            else if (val instanceof ArrayBuffer) {
                // Serialize binary data with ascii85
                obj[key] = ascii85.encode(val); //ascii85.encode(Buffer.from(val)).toString();
                mappings[path] = 'binary';
            }
            else if (val instanceof PathReference) {
                obj[key] = val.path;
                mappings[path] = 'reference';
            }
            else if (val instanceof RegExp) {
                // Queries using the 'matches' filter with a regular expression can now also be used on remote db's
                obj[key] = { pattern: val.source, flags: val.flags };
                mappings[path] = 'regexp';
            }
            else if (typeof val === 'object' && val !== null) {
                process(val, mappings, path);
            }
        });
    };
    const mappings: SerializedDataMap = {};
    process(obj, mappings, '');

    const serialized: SerializedValue = { val: obj };
    if (Object.keys(mappings).length > 0) {
        serialized.map = mappings;
    }
    return serialized;
};

/**
 * Original deserialization method using global `map` and `val` properties
 * @param data
 * @returns
 */
export const deserialize = (data: SerializedValue) => {
    if (data.map === null || typeof data.map === 'undefined') {
        if (typeof data.val === 'undefined') { throw new Error('serialized value must have a val property'); }
        return data.val;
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
    if (typeof data.map === 'string') {
        // Single value
        return deserializeValue(data.map, data.val);
    }
    Object.keys(data.map).forEach(path => {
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
    });

    return data.val;
};
