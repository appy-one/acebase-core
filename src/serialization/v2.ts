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
 * New serialization method using inline `.type` and `.val` properties
 * @param obj
 * @returns
 */
export const serialize2 = (obj: any): V2SerializedValue => {
    // Recursively find data that needs serializing
    const getSerializedValue = (val: any): V2SerializedValue => {
        if (typeof val === 'bigint') {
            // serialize bigint to string
            return <V2SerializedBigInt> {
                '.type': 'bigint',
                '.val': val.toString(),
            };
        }
        else if (val instanceof Date) {
            // serialize date to UTC string
            return <V2SerializedDate> {
                '.type': 'date',
                '.val': val.toISOString(),
            };
        }
        else if (val instanceof ArrayBuffer) {
            // Serialize binary data with ascii85
            return <V2SerializedBinary> {
                '.type': 'binary',
                '.val': ascii85.encode(val),
            };
        }
        else if (val instanceof PathReference) {
            return <V2SerializedReference> {
                '.type': 'reference',
                '.val': val.path,
            };
        }
        else if (val instanceof RegExp) {
            // Queries using the 'matches' filter with a regular expression can now also be used on remote db's
            return <V2SerializedRegExp> {
                '.type': 'regexp',
                '.val': `/${val.source}/${val.flags}`,
            };
        }
        else if (typeof val === 'object' && val !== null) {
            if (val instanceof Array) {
                const copy: V2SerializedArray = [];
                for (let i = 0; i < val.length; i++) {
                    copy[i] = getSerializedValue(val[i]);
                }
                return copy;
            }
            else {
                const copy: V2SerializedObject = {};
                if (val instanceof PartialArray) {
                    // Mark the object as partial ("sparse") array
                    (copy as V2SerializedPartialArray)['.type'] = 'array';
                }
                for (const prop in val) {
                    copy[prop] = getSerializedValue(val[prop]);
                }
                return copy;
            }
        }
        else {
            // Primitive value. Don't serialize
            return <V2SerializedPrimitive>val;
        }
    };

    const serialized = getSerializedValue(obj);
    if (serialized !== null && typeof serialized === 'object' && 'val' in serialized && Object.keys(serialized).length === 1) {
        // acebase-core v1.14.1 made the 'map' property optional.
        // This v2 serialized object might be confused with a v1 without mappings, because it only has a "val" property
        // To prevent this, mark the serialized object with version 2
        serialized['.version'] = 2;
    }
    return serialized;
};

/**
 * New deserialization method using inline `.type` and `.val` properties
 * @param obj
 * @returns
 */
export const deserialize2 = (data: V2SerializedValue): any => {
    if (typeof data !== 'object' || data === null) {
        // primitive value, not serialized
        return data;
    }
    if (typeof (data as V2SerializedObject)['.type'] === 'undefined') {
        // No type given: this is a plain object or array
        if (data instanceof Array) {
            // Plain array, deserialize items into a copy
            const copy = [];
            const arr = data as V2SerializedArray;
            for (let i = 0; i < arr.length; i++) {
                copy.push(deserialize2(arr[i]));
            }
            return copy;
        }
        else {
            // Plain object, deserialize properties into a copy
            const copy = {} as V2SerializedObject;
            const obj = data as V2SerializedObject;
            for (const prop in obj) {
                copy[prop] = deserialize2(obj[prop]);
            }
            return copy;
        }
    }
    else if (typeof (data as any)['.type'] === 'string') {
        const dataType = (data as any)['.type'].toLowerCase();
        if (dataType === 'bigint') {
            const val = (data as V2SerializedBigInt)['.val'];
            return BigInt(val);
        }
        else if (dataType === 'array') {
            // partial ("sparse") array, deserialize children into a copy
            const arr = data as V2SerializedPartialArray;
            const copy = {} as Record<string, any>;
            for (const index in arr) {
                copy[index] = deserialize2(arr[index]);
            }
            delete copy['.type'];
            return new PartialArray(copy);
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
    }
    throw new Error(`Unknown data type "${(data as any)['.type']}" in serialized value`);
};
