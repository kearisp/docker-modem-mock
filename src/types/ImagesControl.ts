import {ImageOptions} from "./ImageOptions";


export interface ImagesControl {
    /** Adds an image without fixtures and returns its id. The previous image with the same name loses the tag. */
    add(name: string, options?: ImageOptions): string;
}
