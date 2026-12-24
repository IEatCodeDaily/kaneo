/*
 * Local replacement for hono/http-exception (KFL-438 D2). The behaviour is
 * Hono's, byte for byte: getResponse() re-wraps a provided `res` body with
 * this.status and the response's own headers, or answers with the message
 * text otherwise.
 */

/*
MIT License

Copyright (c) 2021 - present, Yusuke Wada and Hono contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

export class HTTPException extends Error {
  readonly res?: Response;
  readonly status: number;

  constructor(
    status = 500,
    options: { message?: string; cause?: unknown; res?: Response } = {},
  ) {
    super(options.message, { cause: options.cause });
    this.res = options.res;
    this.status = status;
  }

  getResponse(): Response {
    if (this.res) {
      return new Response(this.res.body, {
        status: this.status,
        headers: this.res.headers,
      });
    }
    return new Response(this.message, { status: this.status });
  }
}
