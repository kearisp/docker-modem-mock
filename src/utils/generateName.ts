const ADJECTIVES = [
    "admiring", "bold", "brave", "clever", "dazzling", "eager", "elegant", "focused", "friendly", "gallant",
    "happy", "jolly", "keen", "loving", "modest", "nifty", "patient", "quirky", "serene", "vibrant"
];

const SURNAMES = [
    "babbage", "bohr", "curie", "darwin", "dijkstra", "einstein", "euler", "fermi", "galileo", "hopper",
    "kepler", "knuth", "lamarr", "lovelace", "newton", "noether", "pasteur", "ritchie", "tesla", "turing"
];

const pick = (items: string[]): string => {
    return items[Math.floor(Math.random() * items.length)];
};

/** A name like the ones Docker gives to containers created without a name. */
export const generateName = (isTaken: (name: string) => boolean = () => false): string => {
    const base = `${pick(ADJECTIVES)}_${pick(SURNAMES)}`;

    let name = base;

    for(let i = 1; isTaken(name); i++) {
        name = `${base}${i}`;
    }

    return name;
};
