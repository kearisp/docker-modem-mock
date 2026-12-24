export const splitLines = (content: Buffer): Buffer[] => {
    const lines: Buffer[] = [];

    for(let start = 0; start < content.length;) {
        const index = content.indexOf("\n", start),
              end = index === -1 ? content.length : index + 1;

        lines.push(content.subarray(start, end));
        start = end;
    }

    return lines;
};
