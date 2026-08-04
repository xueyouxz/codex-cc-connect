import http from "node:http";

const server = http.createServer((request, response) => {
  if (request.url === "/healthz") {
    response.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    response.end("ok\n");
    return;
  }

  if (request.url === "/runtime") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        node: process.version,
        feishuConnectionDisabled:
          process.env.FEISHU_CONNECTION_ENABLED === "false",
      }),
    );
    return;
  }

  response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  response.end("not found\n");
});

server.listen(8080, "0.0.0.0");
