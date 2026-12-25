/** Describes a duration in the same words as Docker does in the status of a container. */
export const humanDuration = (ms: number): string => {
    const seconds = Math.floor(ms / 1000),
          minutes = Math.floor(seconds / 60),
          hours = Math.round(seconds / 3600);

    if(seconds < 1) {
        return "Less than a second";
    }

    if(seconds === 1) {
        return "1 second";
    }

    if(seconds < 60) {
        return `${seconds} seconds`;
    }

    if(minutes === 1) {
        return "About a minute";
    }

    if(minutes < 60) {
        return `${minutes} minutes`;
    }

    if(hours === 1) {
        return "About an hour";
    }

    if(hours < 48) {
        return `${hours} hours`;
    }

    if(hours < 24 * 7 * 2) {
        return `${Math.floor(hours / 24)} days`;
    }

    if(hours < 24 * 30 * 2) {
        return `${Math.floor(hours / 24 / 7)} weeks`;
    }

    if(hours < 24 * 365 * 2) {
        return `${Math.floor(hours / 24 / 30)} months`;
    }

    return `${Math.floor(hours / 24 / 365)} years`;
};
