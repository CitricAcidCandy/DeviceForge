//! Exercise the public protocol through the actual binaries, without a running host.
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver},
    time::Duration,
};

struct Plugin {
    child: Child,
    output: Receiver<Value>,
}

impl Drop for Plugin {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Plugin {
    fn start(profile: &str) -> Self {
        let exe = match profile {
            "compat" => env!("CARGO_BIN_EXE_deviceforge-mcp-compat"),
            "index" => env!("CARGO_BIN_EXE_deviceforge-mcp-index"),
            _ => unreachable!(),
        };
        let mut child = Command::new(exe)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let (tx, output) = mpsc::channel();
        std::thread::spawn(move || {
            for line in lines {
                if tx
                    .send(serde_json::from_str(&line.unwrap()).unwrap())
                    .is_err()
                {
                    break;
                }
            }
        });
        let plugin = Self { child, output };
        assert_eq!(
            plugin.read(),
            json!({"type":"ready","version":1,"profile":profile})
        );
        plugin
    }

    fn read(&self) -> Value {
        self.output
            .recv_timeout(Duration::from_secs(5))
            .expect("adapter response")
    }

    fn send(&mut self, value: Value) {
        writeln!(self.child.stdin.as_mut().unwrap(), "{value}").unwrap();
    }

    fn request(&mut self, id: u64, revision: u64, compact: bool, method: &str, mut params: Value) {
        let mut headers = vec![
            ("host", "host.allowed.test:1234"),
            ("origin", "https://client.example.test"),
            ("content-type", "application/json"),
            ("accept", "application/json, text/event-stream"),
            ("MCP-Protocol-Version", "2026-07-28"),
            ("Mcp-Method", method),
        ];
        params["_meta"] = json!({"io.modelcontextprotocol/protocolVersion":"2026-07-28",
            "io.modelcontextprotocol/clientInfo":{"name":"adapter-tests","version":"1"},
            "io.modelcontextprotocol/clientCapabilities":{}});
        if let Some(name) = params["name"].as_str() {
            headers.push(("Mcp-Name", name));
        }
        let body = json!({"jsonrpc":"2.0","id":17,"method":method,"params":params});
        let uri = if compact {
            "/mcp?a=1&mode=compact"
        } else {
            "/mcp"
        };
        self.send(
            json!({"type":"request","id":id,"revision":revision,"method":"POST","uri":uri,
            "headers":headers,"body":body.to_string(),"log_id":format!("host-{id}")}),
        );
    }

    fn call(&mut self, id: u64, revision: u64, compact: bool, name: &str, args: Value) {
        self.request(
            id,
            revision,
            compact,
            "tools/call",
            json!({"name":name,"arguments":args}),
        );
    }

    fn frame(&self, id: u64, kind: &str) -> Value {
        let frame = self.read();
        assert_eq!(frame["id"], id, "{frame}");
        assert_eq!(frame["type"], kind, "{frame}");
        frame
    }

    fn rpc(&self, id: u64, op: &str, args: Value) -> u64 {
        let rpc = self.frame(id, "rpc");
        assert_eq!(rpc["op"], op);
        assert_eq!(rpc["args"], args);
        rpc["seq"].as_u64().unwrap()
    }

    fn reply(&mut self, id: u64, seq: u64, result: Value) {
        self.send(json!({"type":"reply","id":id,"seq":seq,"result":result}));
    }

    fn catalog(&mut self, id: u64, revision: u64, size: usize) {
        let seq = self.rpc(id, "catalog", json!({}));
        let tools: Vec<_> = (0..size).map(tool).collect();
        self.reply(id, seq, json!({"revision":revision,"tools":tools}));
    }

    fn head(&self, id: u64) {
        let head = self.frame(id, "head");
        assert_eq!(head["status"], 200, "{head}");
        assert!(
            head["headers"]
                .as_array()
                .unwrap()
                .contains(&json!(["x-deviceforge-log-id", format!("host-{id}")]))
        );
    }

    fn result(&self, id: u64) -> Value {
        self.head(id);
        let mut body = Vec::<u8>::new();
        loop {
            let frame = self.read();
            assert_eq!(frame["id"], id);
            if frame["type"] == "end" {
                break;
            }
            assert_eq!(frame["type"], "chunk");
            body.extend(serde_json::from_value::<Vec<u8>>(frame["data"].clone()).unwrap());
        }
        let value: Value = serde_json::from_slice(&body).unwrap();
        if let Some(err) = value.get("error") {
            assert_eq!(err["data"]["log_id"], format!("host-{id}"));
            return err.clone();
        }
        assert_eq!(
            value["result"]["_meta"]["deviceforge/log_id"],
            format!("host-{id}"),
            "{value}"
        );
        value["result"].clone()
    }

    fn event(&self, id: u64) -> Value {
        let data: Vec<u8> =
            serde_json::from_value(self.frame(id, "chunk")["data"].clone()).unwrap();
        let text = String::from_utf8(data).unwrap();
        let payload = text
            .lines()
            .find_map(|line| line.strip_prefix("data:"))
            .unwrap();
        serde_json::from_str(payload).unwrap()
    }
}

fn tool(i: usize) -> Value {
    json!({"name":format!("plugin.test.t{i:03}"),"description":"设备测试。更多说明", "inputSchema":{"type":"object"},"annotations":{"readOnlyHint":true}})
}

#[test]
fn full_and_compact_share_only_the_current_catalog() {
    let mut p = Plugin::start("compat");
    p.request(1, 7, false, "tools/list", json!({}));
    p.catalog(1, 7, 101);
    let page = p.result(1);
    assert_eq!(page["tools"].as_array().unwrap().len(), 100);
    assert_eq!(page["tools"][0]["annotations"]["readOnlyHint"], true);
    assert_eq!(page["nextCursor"], "7:100");
    p.request(2, 7, false, "tools/list", json!({"cursor":"7:100"}));
    assert_eq!(p.result(2)["tools"][0]["name"], "plugin.test.t100");
    p.request(3, 7, true, "tools/list", json!({}));
    assert_eq!(p.result(3)["tools"].as_array().unwrap().len(), 5);
    p.call(
        4,
        7,
        true,
        "deviceforge.search_tools",
        json!({"query":"TEST"}),
    );
    let items = &p.result(4)["structuredContent"];
    assert_eq!(items["nextCursor"], "7:10");
    assert_eq!(items["tools"][0]["description"], "设备测试");
    p.request(5, 8, false, "tools/list", json!({"cursor":"7:100"}));
    p.catalog(5, 8, 3);
    assert_eq!(p.result(5)["code"], -32602);
    p.call(
        6,
        8,
        true,
        "deviceforge.search_tools",
        json!({"cursor":"7:10"}),
    );
    assert_eq!(p.result(6)["isError"], true);
}

#[test]
fn compact_target_and_host_permission_error() {
    let mut p = Plugin::start("compat");
    let name = "plugin.test.t000";
    let input = json!({"text":"甲\n乙","items":[null,true,1]});
    p.call(
        1,
        9,
        true,
        "deviceforge.describe_tool",
        json!({"name":name}),
    );
    let seq = p.rpc(1, "describe", json!({"name":name}));
    p.reply(1, seq, tool(0));
    assert_eq!(p.result(1)["structuredContent"], tool(0));
    p.call(
        2,
        9,
        true,
        "deviceforge.call_tool",
        json!({"name":name,"arguments":input}),
    );
    let first = p.rpc(2, "describe", json!({"name":name}));
    p.reply(2, first, tool(0));
    let seq = p.rpc(
        2,
        "invoke",
        json!({"name":name,"arguments":input,"revision":9}),
    );
    assert_ne!(seq, first);
    let error = json!({"code":"forbidden","message":"权限不足"});
    p.send(json!({"type":"reply","id":2,"seq":seq,"error":error}));
    let result = p.result(2);
    assert_eq!(result["isError"], true);
    assert_eq!(result["structuredContent"], error);
    p.call(3, 9, true, name, json!({}));
    assert_eq!(p.result(3)["isError"], true);
}

#[test]
fn index_only_exposes_search_and_execute_and_uses_snapshot_revision() {
    let mut p = Plugin::start("index");
    p.request(1, 42, true, "tools/list", json!({}));
    let list = p.result(1);
    assert!(list["ttlMs"].as_u64().unwrap() > 0);
    let names: Vec<_> = list["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["deviceforge.search", "deviceforge.execute"]);
    let name = "plugin.test.t000";
    p.call(2, 42, false, "deviceforge.search", json!({"id":name}));
    let seq = p.rpc(2, "catalog", json!({"summary":true}));
    p.reply(
        2,
        seq,
        json!({"revision":42,"tools":[{"name":name,"inputSchema":{}}]}),
    );
    let seq = p.rpc(2, "describe", json!({"name":name,"revision":42}));
    p.reply(2, seq, tool(0));
    assert_eq!(p.result(2)["structuredContent"]["revision"], 42);
    let input = json!({"id":name,"arguments":{"id":"原文"},"revision":42});
    p.call(3, 42, false, "deviceforge.execute", input.clone());
    let seq = p.rpc(
        3,
        "invoke",
        json!({"name":name,"arguments":input["arguments"],"revision":42,"result":{"max_chars":8000}}),
    );
    p.reply(3, seq, json!({"ok":true}));
    assert_eq!(p.result(3)["structuredContent"]["ok"], true);
    let large = json!({"data":"中文".repeat(1500),"end":"末尾"});
    for (id, view, expected) in [
        (6, json!({"detail":"full"}), json!({"detail":"full"})),
        (7, json!({"limit":3}), json!({"limit":3, "max_chars":8000})),
    ] {
        let mut paged = input.clone();
        paged["result"] = view;
        p.call(id, 42, false, "deviceforge.execute", paged);
        let seq = p.rpc(
            id,
            "invoke",
            json!({"name":name,"arguments":input["arguments"],"revision":42,"result":expected}),
        );
        p.reply(id, seq, large.clone());
        let response = p.result(id);
        assert_eq!(response["structuredContent"], large);
        let text = response["content"][0]["text"].as_str().unwrap();
        if id == 6 {
            assert_eq!(serde_json::from_str::<Value>(text).unwrap(), large);
        } else {
            assert!(text.len() < 768 && !text.contains('�'));
        }
    }
    p.call(4, 43, false, "deviceforge.execute", input);
    let seq = p.rpc(4, "catalog", json!({"summary":true}));
    p.reply(4, seq, json!({"revision":43,"tools":[tool(0)]}));
    let failed = p.result(4);
    assert_eq!(failed["isError"], true);
    assert_eq!(failed["structuredContent"]["code"], "invalid_input");
    assert!(failed["content"].to_string().contains("deviceforge.search"));
    p.call(5, 43, false, name, json!({}));
    assert_eq!(p.result(5)["isError"], true);
}

#[test]
fn index_explicit_schema_is_complete_in_text() {
    let mut p = Plugin::start("index");
    let name = "deviceforge.ui_snapshot";
    p.call(
        1,
        42,
        false,
        "deviceforge.search",
        json!({"id":name,"view":"schema"}),
    );
    let seq = p.rpc(1, "catalog", json!({"summary":true}));
    p.reply(
        1,
        seq,
        json!({"revision":42,"tools":[{"name":name,"inputSchema":{}}]}),
    );
    let seq = p.rpc(1, "describe", json!({"name":name,"revision":42}));
    let schema = json!({"type":"object","description":"参数".repeat(3000)});
    p.reply(1, seq, json!({"inputSchema":schema}));
    let result = p.result(1);
    let text: Value = serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(text, result["structuredContent"]);
    assert_eq!(text["inputSchema"], schema);
}

#[test]
fn cancelling_an_inflight_request_does_not_affect_another() {
    let mut p = Plugin::start("compat");
    let name = "plugin.test.t000";
    let args = json!({"name":name,"arguments":{},"revision":7});
    p.call(1, 7, false, name, json!({}));
    p.catalog(1, 7, 1);
    let first = p.rpc(1, "invoke", args.clone());
    p.call(2, 7, false, name, json!({}));
    let second = p.rpc(2, "invoke", args);
    p.send(json!({"type":"cancel","id":1}));
    p.frame(1, "end");
    p.reply(1, first, json!({"late":true}));
    for offset in 1..=16 {
        p.reply(2, second + offset, json!({"wrong":true}));
    }
    p.reply(2, second, json!({"ok":true}));
    assert_eq!(p.result(2)["structuredContent"], json!({"ok":true}));
}

#[test]
fn full_schema_is_available_for_header_checks_even_before_listing() {
    let mut p = Plugin::start("compat");
    let mut definition = tool(0);
    definition["inputSchema"]["properties"] =
        json!({"region":{"type":"string","x-mcp-header":"Region"}});
    p.call(1, 7, false, "plugin.test.t000", json!({"region":"west"}));
    let seq = p.rpc(1, "catalog", json!({}));
    p.reply(1, seq, json!({"revision":7,"tools":[definition]}));
    let head = p.frame(1, "head");
    assert_eq!(head["status"], 400);
    let body: Vec<u8> = serde_json::from_value(p.frame(1, "chunk")["data"].clone()).unwrap();
    let error: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(error["error"]["data"]["log_id"], "host-1");
    assert!(
        error["error"]["message"]
            .as_str()
            .unwrap()
            .contains("Mcp-Param-Region")
    );
    p.frame(1, "end");
}

#[test]
fn subscription_reuses_host_log_id_and_stops_on_cancel() {
    let mut p = Plugin::start("compat");
    p.request(
        1,
        7,
        false,
        "subscriptions/listen",
        json!({"notifications":{"toolsListChanged":true}}),
    );
    p.head(1);
    assert_eq!(
        p.event(1)["method"],
        "notifications/subscriptions/acknowledged"
    );
    for rev in [7, 8] {
        if rev == 8 {
            p.send(json!({"type":"revision","revision":rev}));
        }
        let event = p.event(1);
        assert_eq!(event["method"], "notifications/tools/list_changed");
        assert_eq!(event["params"]["_meta"]["deviceforge/log_id"], "host-1");
        assert_eq!(
            event["params"]["_meta"]["io.modelcontextprotocol/subscriptionId"],
            17
        );
    }
    p.send(json!({"type":"cancel","id":1}));
    p.frame(1, "end");
}

#[test]
fn compat_initialization_and_discovery_retain_guidance() {
    let mut p = Plugin::start("compat");
    p.request(1,0,false,"initialize",json!({"protocolVersion":"2026-07-28","clientInfo":{"name":"contract","version":"1"},"capabilities":{}}));
    let init = p.result(1);
    assert_eq!(init["serverInfo"]["name"], "deviceforge", "{init}");
    assert!(
        init["instructions"]
            .as_str()
            .unwrap()
            .contains("deviceforge.get_plugin_development_guide")
    );
    p.request(2, 0, true, "server/discover", json!({}));
    let discovery = p.result(2);
    assert_eq!(
        discovery["instructions"], init["instructions"],
        "{discovery}"
    );
    assert_eq!(discovery["capabilities"]["tools"]["listChanged"], true);
}

#[test]
fn simultaneous_lists_share_one_rpc_and_keep_separate_logs() {
    let mut p = Plugin::start("compat");
    p.request(1, 0, false, "tools/list", json!({}));
    let seq = p.rpc(1, "catalog", json!({}));
    p.request(2, 0, false, "tools/list", json!({}));
    p.reply(1, seq, json!({"revision":0,"tools":[tool(0)]}));
    let mut bodies = [Vec::<u8>::new(), Vec::new()];
    let mut complete = [false; 2];
    while !complete.iter().all(|done| *done) {
        let frame = p.read();
        let i = frame["id"].as_u64().unwrap() as usize - 1;
        match frame["type"].as_str().unwrap() {
            "head" => assert_eq!(frame["status"], 200),
            "chunk" => {
                bodies[i].extend(serde_json::from_value::<Vec<u8>>(frame["data"].clone()).unwrap())
            }
            "end" => complete[i] = true,
            _ => panic!("unexpected frame: {frame}"),
        }
    }
    for (i, body) in bodies.iter().enumerate() {
        let v: Value = serde_json::from_slice(body).unwrap();
        assert_eq!(
            v["result"]["_meta"]["deviceforge/log_id"],
            format!("host-{}", i + 1)
        );
        assert_eq!(v["result"]["tools"][0]["name"], tool(0)["name"]);
    }
}

#[test]
fn cancelling_catalog_leader_releases_waiters_and_large_results_are_chunked() {
    let mut p = Plugin::start("compat");
    p.request(1, 5, false, "tools/list", json!({}));
    p.rpc(1, "catalog", json!({}));
    p.send(json!({"type":"cancel","id":1}));
    p.frame(1, "end");
    p.request(2, 5, false, "tools/list", json!({}));
    p.catalog(2, 5, 1);
    assert_eq!(p.result(2)["tools"][0]["name"], tool(0)["name"]);
    let name = "deviceforge.get_job";
    p.call(3, 5, true, name, json!({"id":"job-1"}));
    let seq = p.rpc(
        3,
        "invoke",
        json!({"name":name,"arguments":{"id":"job-1"},"revision":5}),
    );
    let data = json!({"output":"设备\n".repeat(42000)});
    p.reply(3, seq, data.clone());
    assert_eq!(p.result(3)["structuredContent"], data);
}
