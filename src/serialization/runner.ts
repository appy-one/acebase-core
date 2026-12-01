/**
 * Options for the async (de)serialization functions
 */
export interface SerializeAsyncOptions {
    /**
     * Amount of values to process before yielding to the event loop. Default is `1000`
     */
    batchSize?: number;
}

export const DEFAULT_BATCH_SIZE = 1000;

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
export const runSync = <T>(generator: Generator<void, T>): T => {
    let result = generator.next();
    while (!result.done) { result = generator.next(); }
    return result.value;
};

/**
 * Runs a (de)serialization generator to completion, yielding to the event loop each time the generator yields
 */
export const runAsync = async <T>(generator: Generator<void, T>): Promise<T> => {
    let result = generator.next();
    while (!result.done) {
        await yieldToEventLoop();
        result = generator.next();
    }
    return result.value;
};
