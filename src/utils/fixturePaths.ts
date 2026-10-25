export const getImagePath = (version: string, image: string, tag: string): string => {
    return `records/${version}/image/${image}/${tag}.json`;
};

export const getPullPath = (version: string, image: string, tag: string): string => {
    return `records/${version}/pull/${image}/${tag}.jsonl`;
};

export const getBuildPath = (version: string, builderVersion: string, image: string, tag: string): string => {
    return `records/${version}/build-${builderVersion}/${image}/${tag}.jsonl`;
};
