import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import yaml

config = yaml.safe_load(Path("/proof/production-config.yaml").read_text())
intercepted = (
    config.get("litellm_settings", {})
    .get("websearch_interception_params", {})
    .get("enabled_providers", [])
)
coverage = {"unguarded_models": [], "unintercepted_providers": []}
for item in config["model_list"]:
    if "text-embedding" not in item["litellm_params"]["model"]:
        if "web_search_options" not in item["litellm_params"].get("additional_drop_params", []):
            coverage["unguarded_models"].append(item["model_name"])
        provider = item["litellm_params"]["model"].split("/", 1)[0]
        if provider not in intercepted:
            coverage["unintercepted_providers"].append(provider)
    item["model_name"] = "trial-model"
    item["litellm_params"].update(
        {
            "model": "openai/gpt-4o-mini",
            "api_key": "local-model-only",
            "api_base": "http://mock:8000/v1",
        }
    )
config["model_list"] = config["model_list"][:1]
config["search_tools"] = [
    {
        "search_tool_name": name,
        "litellm_params": {
            "search_provider": "tavily",
            "api_key": "local-search-only",
            "api_base": "http://mock:8000",
        },
    }
    for name in ["skillhub-web-search", "other-search"]
]
Path("/proof/gateway-config.yaml").write_text(yaml.safe_dump(config))
Path("/proof/native-search-coverage.json").write_text(json.dumps(coverage))
calls = []
model_calls = []


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def answer(self, code, body):
        raw = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self.answer(200, {"calls": calls, "model_calls": model_calls})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path != "/search":
            model_calls.append(
                {
                    "path": self.path,
                    "tools": body.get("tools"),
                    "web_search_options": body.get("web_search_options"),
                }
            )
            denied = "not allowed to access search tool" in json.dumps(body)
            search_requested = any(
                tool.get("name", tool.get("function", {}).get("name")) == "litellm_web_search"
                for tool in body.get("tools", [])
            )
            text = "not allowed to access search tool" if denied else "local model proof"
            arguments = json.dumps({"query": "native local source proof"})
            if self.path == "/v1/chat/completions":
                message = {"role": "assistant", "content": text}
                if search_requested and not denied:
                    message = {
                        "role": "assistant",
                        "content": None,
                        "tool_calls": [
                            {
                                "id": "call_proof",
                                "type": "function",
                                "function": {"name": "litellm_web_search", "arguments": arguments},
                            }
                        ],
                    }
                self.answer(
                    200,
                    {
                        "id": "chatcmpl-proof",
                        "object": "chat.completion",
                        "created": int(time.time()),
                        "model": "gpt-4o-mini",
                        "choices": [
                            {
                                "index": 0,
                                "message": message,
                                "finish_reason": "tool_calls"
                                if search_requested and not denied
                                else "stop",
                            }
                        ],
                        "usage": {"prompt_tokens": 4, "completion_tokens": 3, "total_tokens": 7},
                    },
                )
            else:
                output = [
                    {
                        "type": "message",
                        "id": "msg_proof",
                        "role": "assistant",
                        "status": "completed",
                        "content": [{"type": "output_text", "text": text, "annotations": []}],
                    }
                ]
                if search_requested and not denied:
                    output = [
                        {
                            "type": "function_call",
                            "id": "fc_proof",
                            "call_id": "call_proof",
                            "name": "litellm_web_search",
                            "arguments": arguments,
                            "status": "completed",
                        }
                    ]
                self.answer(
                    200,
                    {
                        "id": "resp_proof",
                        "object": "response",
                        "created_at": int(time.time()),
                        "status": "completed",
                        "model": "gpt-4o-mini",
                        "output": output,
                        "usage": {"input_tokens": 4, "output_tokens": 3, "total_tokens": 7},
                    },
                )
            return
        calls.append({"query": body.get("query"), "path": self.path})
        self.answer(
            200,
            {
                "results": [
                    {
                        "title": "Checked source",
                        "url": "https://example.test/checked-source",
                        "content": "Local fake-provider evidence.",
                    }
                ]
            },
        )


ThreadingHTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
