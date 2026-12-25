import {HttpException} from "../exceptions/HttpException";


export type ImageReference = {
    /** The short form that Docker shows: `node` for `docker.io/library/node`. */
    repository: string;
    tag?: string;
    digest?: string;
};

const DEFAULT_DOMAIN = "docker.io",
      DEFAULT_NAMESPACE = "library/";

const PATH_COMPONENT = "[a-z0-9]+(?:(?:\\.|_|__|-+)[a-z0-9]+)*",
      PATH_PATTERN = new RegExp(`^${PATH_COMPONENT}(?:/${PATH_COMPONENT})*$`);

export const isTag = (tag: string): boolean => /^\w[\w.-]{0,127}$/.test(tag);

const splitDomain = (reference: string): [domain: string, rest: string] => {
    const index = reference.indexOf("/"),
          first = reference.slice(0, Math.max(index, 0));

    if(!/[.:]/.test(first) && first !== "localhost" && first === first.toLowerCase()) {
        return [DEFAULT_DOMAIN, reference];
    }

    return [first === "index.docker.io" ? DEFAULT_DOMAIN : first, reference.slice(index + 1)];
};

export const parseReference = (reference: string): ImageReference => {
    const [domain, rest] = splitDomain(reference),
          [name, digest] = rest.split("@"),
          [shortPath, tag] = name.split(/:(.*)/),
          path = domain === DEFAULT_DOMAIN && !shortPath.includes("/") ? `${DEFAULT_NAMESPACE}${shortPath}` : shortPath;

    if(path !== path.toLowerCase()) {
        throw new HttpException(400, `invalid reference format: repository name (${path}) must be lowercase`);
    }

    if(!PATH_PATTERN.test(path) || tag !== undefined && !isTag(tag)) {
        throw new HttpException(400, "invalid reference format");
    }

    const repository = domain === DEFAULT_DOMAIN
        ? path.replace(new RegExp(`^${DEFAULT_NAMESPACE}`), "")
        : `${domain}/${path}`;

    return {repository, tag, digest};
};

/** The full form of a name: `node` is `node:latest`. */
export const formatReference = ({repository, tag, digest}: ImageReference): string => {
    return digest ? `${repository}@${digest}` : `${repository}:${tag ?? "latest"}`;
};
