import { serialize, deserialize, serializeAsync, deserializeAsync, serialize2, deserialize2, serialize2Async, deserialize2Async, detectSerializeVersion } from './transport';
import { PartialArray } from './partial-array';
import { encodeString } from './utils';
import { PathReference } from './path-reference';

describe('Transport (de)serializing', () => {

    it('single values', () => {
        {
            // v1 date
            const val = new Date();
            const ser = serialize(val);
            expect(ser).toEqual({ map: 'date', val: val.toISOString() });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2 date
            const val = new Date();
            const ser = serialize2(val);
            expect(ser as any).toEqual({ '.type': 'date', '.val': val.toISOString() });
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }
        {
            // v1 regexp
            const val = /test/ig;
            const ser = serialize(val);
            expect(ser).toEqual({ map: 'regexp', val: { pattern: 'test', flags: 'gi' } });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2 regexp
            const val = /test/ig;
            const ser = serialize2(val);
            expect(ser as any).toEqual({ '.type': 'regexp', '.val': `/${val.source}/${val.flags}` });
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }
        {
            // v1 binary
            const val = encodeString('AceBase rocks').buffer;
            const ser = serialize(val);
            expect(ser).toEqual({ map: 'binary', val: `<~6"=Im@<6!&Ec5H'Er~>` });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2 binary
            const val = encodeString('AceBase rocks').buffer;
            const ser = serialize2(val);
            expect(ser as any).toEqual({ '.type': 'binary', '.val': `<~6"=Im@<6!&Ec5H'Er~>` });
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }
        {
            // v1 path reference
            const val = new PathReference('other/path');
            const ser = serialize(val);
            expect(ser).toEqual({ map: 'reference', val: `other/path` });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2 path reference
            const val = new PathReference('other/path');
            const ser = serialize2(val);
            expect(ser as any).toEqual({ '.type': 'reference', '.val': `other/path` });
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }
        {
            // v1 bigint
            const str = '2983834762734857652534876237876233438476';
            const val = BigInt(str);
            const ser = serialize(val);
            expect(ser).toEqual({ map: 'bigint', val: str });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2 bigint
            const str = '2983834762734857652534876237876233438476';
            const val = BigInt(str);
            const ser = serialize2(val);
            expect(ser as any).toEqual({ '.type': 'bigint', '.val': str });
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }
    });

    it('object values', () => {

        {
            // v1 object with date property
            const val = { text: 'Some text', date: new Date() };
            const ser = serialize(val);
            expect(ser).toEqual({ map: { 'date': 'date' }, val: { text: val.text, date: val.date.toISOString() } });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2
            const val = { text: 'Some text', date: new Date() };
            const ser = serialize2(val);
            expect(ser as any).toEqual({ text: val.text, date: { '.type': 'date', '.val': val.date.toISOString() } });
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }
        {
            // v1 object without serializable property
            const val = { text: 'Some text' };
            const ser = serialize(val);
            expect(ser).toEqual({ val: { text: val.text } });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);
        }
        {
            // v2
            const val = { text: 'Some text' };
            const ser = serialize2(val);
            expect(ser as any).toEqual(val);
            const check = deserialize2(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(2);
        }

        {
        // v1 object with multiple nested properties that need serializing
            const val = {
                text: 'Some text',
                date: new Date('2022-04-22'),
                sub1: {
                    edited: new Date(),
                    sub2: {
                        changed: new Date('2022-06-01'),
                        bigNumber: BigInt('986345948793545534'),
                    },
                },
            };
            const ser = serialize(val);
            expect(ser).toEqual({
                map: {
                    'date': 'date',
                    'sub1/edited': 'date',
                    'sub1/sub2/changed': 'date',
                    'sub1/sub2/bigNumber': 'bigint',
                },
                val: {
                    text: val.text,
                    date: val.date.toISOString(),
                    sub1: {
                        edited: val.sub1.edited.toISOString(),
                        sub2: {
                            changed: val.sub1.sub2.changed.toISOString(),
                            bigNumber: val.sub1.sub2.bigNumber.toString(),
                        },
                    },
                },
            });
            const check = deserialize(ser);
            expect(check).toEqual(val);
            const ver = detectSerializeVersion(ser);
            expect(ver).toBe(1);

            // v2
            const ser2 = serialize2(val);
            expect(ser2 as any).toEqual({
                text: val.text,
                date: { '.type': 'date', '.val': val.date.toISOString() },
                sub1: {
                    edited: { '.type': 'date', '.val': val.sub1.edited.toISOString() },
                    sub2: {
                        changed: { '.type': 'date', '.val': val.sub1.sub2.changed.toISOString() },
                        bigNumber: { '.type': 'bigint', '.val': val.sub1.sub2.bigNumber.toString() },
                    },
                },
            });
            const check2 = deserialize2(ser2);
            expect(check2).toEqual(val);
            const ver2 = detectSerializeVersion(ser2);
            expect(ver2).toBe(2);
        }
    });

    it('partial (sparse) arrays', () => {
        // v1 partial array:
        const val = new PartialArray({
            5: 'text',
            12: new Date(),
            26: { date: new Date() },
        });
        const ser = serialize(val);
        expect(ser).toEqual({
            map: {
                '': 'array',
                '12': 'date',
                '26/date': 'date',
            },
            val: new PartialArray({
                5: val[5],
                12: val[12].toISOString(),
                26: {
                    date: val[26].date.toISOString(),
                },
            }),
        });
        const check = deserialize(ser);
        expect(check).toEqual(val);
        const ver = detectSerializeVersion(ser);
        expect(ver).toBe(1);

        // v2 date
        const ser2 = serialize2(val);
        expect(ser2 as any).toEqual({
            '.type': 'array',
            5: val[5],
            12: {
                '.type': 'date',
                '.val': val[12].toISOString(),
            },
            26: {
                date: {
                    '.type': 'date',
                    '.val': val[26].date.toISOString(),
                },
            },
        });
        const check2 = deserialize2(ser2);
        expect(check2).toEqual(val);
        const ver2 = detectSerializeVersion(ser2);
        expect(ver2).toBe(2);
    });
    describe('async v2', () => {
        const createValue = () => ({
            text: 'Some text',
            nr: 42,
            bool: true,
            nothing: null as any,
            date: new Date(),
            big: BigInt(1e20),
            binary: encodeString('binary data').buffer,
            ref: new PathReference('some/path'),
            regexp: /^abc$/gi,
            arr: [1, 'two', new Date(), { nested: [BigInt(3), [new Date()]] }],
            partial: new PartialArray({ 5: 'text', 12: new Date(), 26: { date: new Date() } }),
            deep: { a: { b: { c: { d: { e: new Date() } } } } },
        });

        it('produces the same results as sync versions', async () => {
            for (const batchSize of [1, 2, 3, 7, 1000]) {
                const val = createValue();
                const ser = serialize2(val);
                const serAsync = await serialize2Async(val, { batchSize });
                expect(serAsync as any).toEqual(ser);
                expect(JSON.stringify(serAsync)).toEqual(JSON.stringify(ser)); // same property order
                const deser = deserialize2(ser);
                const deserAsync = await deserialize2Async(ser, { batchSize });
                expect(deserAsync).toEqual(deser);
                expect(deserAsync).toEqual(val);
            }
            // Top level values
            for (const val of ['text', 1, null, true, new Date(), BigInt(5), [], {}, { val: 'v1 lookalike' }]) {
                const ser = serialize2(val);
                expect(await serialize2Async(val, { batchSize: 1 }) as any).toEqual(ser);
                expect(await deserialize2Async(ser, { batchSize: 1 })).toEqual(deserialize2(ser));
            }
        });

        it('rejects on invalid data', async () => {
            await expectAsync(deserialize2Async({ a: { '.type': 'unknown', '.val': 'x' } } as any)).toBeRejectedWithError(/Unknown data type/);
        });

        it('yields to the event loop', async () => {
            const val = { items: new Array(10000).fill(0).map((_, i) => ({ i, date: new Date() })) };
            let ticks = 0;
            const interval = setInterval(() => ticks++, 0);
            const ser = await serialize2Async(val, { batchSize: 100 });
            const serTicks = ticks;
            await deserialize2Async(ser, { batchSize: 100 });
            clearInterval(interval);
            expect(serTicks).toBeGreaterThan(0);
            expect(ticks).toBeGreaterThan(serTicks);
            expect(ser as any).toEqual(serialize2(val));
        });
    });

    describe('async v1', () => {
        const createValue = () => ({
            text: 'Some text',
            nr: 42,
            nothing: null as any,
            fn: () => 'skipped',
            date: new Date(),
            big: BigInt(1e20),
            binary: encodeString('binary data').buffer,
            typed: new Uint8Array([1, 2, 3]),
            ref: new PathReference('some/path'),
            regexp: /^abc$/gi,
            arr: [1, 'two', new Date(), { nested: [BigInt(3), [new Date()]] }],
            partial: new PartialArray({ 5: 'text', 12: new Date(), 26: { date: new Date() } }),
            deep: { a: { b: { c: { d: { e: new Date() } } } } },
        });
        // deserialize works in place, so create a copy for each call
        const copy = (ser: any) => JSON.parse(JSON.stringify(ser));

        it('produces the same results as sync versions', async () => {
            for (const batchSize of [1, 2, 3, 7, 1000]) {
                const val = createValue();
                const ser = serialize(val);
                const serAsync = await serializeAsync(val, { batchSize });
                expect(serAsync).toEqual(ser);
                expect(JSON.stringify(serAsync)).toEqual(JSON.stringify(ser)); // same property & mapping order
                const deserAsync = await deserializeAsync(copy(ser), { batchSize });
                expect(deserAsync).toEqual(deserialize(copy(ser)));
            }
            // Top level values
            for (const val of ['text', 1, null, true, new Date(), BigInt(5), /re/g, [], {}]) {
                const ser = serialize(val);
                expect(await serializeAsync(val, { batchSize: 1 })).toEqual(ser);
                expect(await deserializeAsync(copy(ser), { batchSize: 1 })).toEqual(deserialize(copy(ser)));
            }
        });

        it('skips functions and serializes typed arrays as binary', async () => {
            const ser = await serializeAsync({ fn: () => 1, typed: new Uint8Array([1, 2, 3]) });
            expect(ser.val).toEqual({ typed: jasmine.any(String) });
            expect(ser.map).toEqual({ typed: 'binary' });
            const check = deserialize(ser);
            expect(new Uint8Array(check.typed)).toEqual(new Uint8Array([1, 2, 3]));
        });

        it('does not alter the original object', async () => {
            const val = createValue();
            const date = val.date;
            await serializeAsync(val, { batchSize: 1 });
            expect(val.date).toBe(date);
            expect(val.arr[2]).toEqual(jasmine.any(Date));
        });

        it('rejects on circular references', async () => {
            const val: any = { a: { b: {} } };
            val.a.b.c = val.a;
            expect(() => serialize(val)).toThrowError(ReferenceError);
            await expectAsync(serializeAsync(val)).toBeRejectedWithError(ReferenceError);
            // Same object referenced twice (not circular) is fine
            const shared = { date: new Date() };
            const ser = await serializeAsync({ a: shared, b: shared });
            expect(ser.map).toEqual({ 'a/date': 'date', 'b/date': 'date' });
        });

        it('yields to the event loop', async () => {
            const val = { items: new Array(10000).fill(0).map((_, i) => ({ i, date: new Date() })) };
            let ticks = 0;
            const interval = setInterval(() => ticks++, 0);
            const ser = await serializeAsync(val, { batchSize: 100 });
            const serTicks = ticks;
            await deserializeAsync(copy(ser), { batchSize: 100 });
            clearInterval(interval);
            expect(serTicks).toBeGreaterThan(0);
            expect(ticks).toBeGreaterThan(serTicks);
            expect(ser).toEqual(serialize(val));
        });
    });
});
