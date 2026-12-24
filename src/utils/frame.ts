import {StreamType} from "../types/StreamType";


/** Docker puts an 8-byte header before every piece of output, unless there is a TTY. */
export const frame = (type: StreamType, content: Buffer): Buffer => {
    const header = Buffer.alloc(8);

    header.writeUInt8(type, 0);
    header.writeUInt32BE(content.length, 4);

    return Buffer.concat([header, content]);
};
