import {CommandMatch} from "../types/CommandMatch";


export const matchCommand = (command: CommandMatch, cmd: string[]): boolean => {
    if(typeof command === "string") {
        return cmd[0] === command;
    }

    if(Array.isArray(command)) {
        return command.every((arg, index) => cmd[index] === arg);
    }

    // Unlike test(), search() doesn't depend on lastIndex of a global pattern
    return cmd.join(" ").search(command) !== -1;
};
