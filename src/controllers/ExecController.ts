import {Duplex} from "stream";
import {Body, Controller, Get, Param, Post, Query} from "../http";
import {ExecManager} from "../makes/ExecManager";


@Controller("/exec")
export class ExecController {
    public constructor(
        protected readonly exec: ExecManager
    ) {}

    @Post(":id/start")
    public start(@Param("id") id: string, @Body() body: any): Promise<Duplex> {
        return this.exec.start(id, body);
    }

    @Post(":id/resize")
    public resize(@Param("id") id: string, @Query() query: {h: string; w: string}): void {
        this.exec.resize(id, {
            h: parseInt(query.h),
            w: parseInt(query.w)
        });
    }

    @Get(":id/json")
    public inspect(@Param("id") id: string) {
        return this.exec.inspect(id);
    }
}
