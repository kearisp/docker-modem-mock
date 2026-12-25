import {Duplex} from "stream";
import {Controller, Post} from "../http";


@Controller("/session")
export class SessionController {
    /** Nobody is on the other side: the input is dropped, and the stream ends when the client ends it. */
    @Post()
    public create(): Duplex {
        const stream: Duplex = new Duplex({
            read: () => undefined,
            write: (_chunk, _encoding, callback) => callback(),
            final: (callback) => {
                stream.push(null);
                callback();
            }
        });

        return stream;
    }
}
