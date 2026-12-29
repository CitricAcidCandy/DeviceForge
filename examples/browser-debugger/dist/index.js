import * as e from "react";
import { createElement as t } from "react";
import { createRoot as n } from "react-dom/client";
import { Fragment as r, jsx as i, jsxs as a } from "react/jsx-runtime";
//#region examples/browser-debugger/src/protocol.ts
function o(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
function s(e) {
	return o(e) ? e : {};
}
function c(e) {
	return Array.isArray(e) ? e : [];
}
function l(e, t = "") {
	return typeof e == "string" ? e : t;
}
function u(e, t = 0) {
	return typeof e == "number" && Number.isFinite(e) ? e : t;
}
function d(e, t = 0) {
	if (t > 48) throw Error("JSON 嵌套超过 48 层");
	if (e === null || typeof e == "string" || typeof e == "boolean" || typeof e == "number" && Number.isFinite(e)) return e;
	if (Array.isArray(e)) return e.map((e) => d(e, t + 1));
	if (o(e)) return Object.fromEntries(Object.entries(e).map(([e, n]) => [e, d(n, t + 1)]));
	throw Error("参数必须是有限 JSON");
}
function f(e) {
	if (new TextEncoder().encode(e).length > 131072) throw Error("JSON 输入不能超过 128 KiB");
	return d(JSON.parse(e));
}
var p = class extends Error {
	code;
	logId;
	unconfirmed;
	constructor(e, t, n = null, r = !1) {
		super(e), this.name = "DebuggerFailure", this.code = t, this.logId = n, this.unconfirmed = r;
	}
};
function m(e) {
	if (e instanceof p) return e;
	let t = s(e);
	return new p(e instanceof Error ? e.message : "调试请求失败", l(t.code, "debugger_failed"), l(t.logId) || null, /unconfirmed|timeout|cancel/i.test(l(t.code)));
}
function h(e, t) {
	return new Promise((n, r) => {
		let i = () => r(new p("等待已取消或到期；已派发动作的结果需要核对，不会自动重放", "debugger_wait_unconfirmed", null, !0));
		t.aborted ? (e.catch(() => void 0), i()) : (t.addEventListener("abort", i, { once: !0 }), e.then(n, r).finally(() => t.removeEventListener("abort", i)));
	});
}
var g = (e) => JSON.stringify([
	e.kind,
	e.instanceId,
	e.pluginId,
	e.generation
]);
function _(e) {
	return {
		target_kind: e.kind,
		instance_id: e.instanceId,
		plugin_id: e.pluginId,
		generation: e.generation,
		version: e.version
	};
}
function v(e, t = null) {
	let n = s(e), r = l(n.plugin_id);
	return r ? {
		kind: n.target_kind === "server" ? "server" : "browser",
		instanceId: l(n.instance_id) || t,
		pluginId: r,
		...l(n.name) && { name: l(n.name) },
		generation: l(n.generation) || null,
		version: l(n.version) || null
	} : null;
}
function y(e) {
	let t = s(e), n = [];
	for (let e of c(t.browser_targets)) {
		let t = v(e);
		t && n.push(t);
	}
	for (let e of c(t.browser_instances)) {
		let t = s(e);
		for (let e of c(t.plugins)) {
			let r = v(e, l(t.instance_id) || null);
			r && n.push(r);
		}
	}
	for (let e of c(t.server_plugins)) {
		let t = s(e), r = l(t.id), i = l(s(t.metadata).name) || l(t.name);
		r && n.push({
			kind: "server",
			instanceId: null,
			pluginId: r,
			...i && { name: i },
			generation: l(t.generation) || null,
			version: l(t.version) || null
		});
	}
	return [...new Map(n.map((e) => [g(e), e])).values()];
}
function b(e) {
	let t = s(e);
	if (!l(t.id) || !Array.isArray(t.nodes)) return null;
	let n = [];
	for (let e of t.nodes) {
		let t = s(e);
		if (!l(t.id) || !Number.isSafeInteger(t.generation) || !Number.isSafeInteger(t.revision)) throw Error("UI 节点缺少有效的标识、代次或修订");
		let r = d(t);
		if (!x(r)) throw Error("UI 节点不是对象");
		n.push({
			id: l(t.id),
			generation: u(t.generation),
			revision: u(t.revision),
			parentId: l(t.parentId) || null,
			name: l(t.name),
			role: l(t.role),
			raw: r
		});
	}
	return {
		id: l(t.id),
		observedAt: u(t.observedAt),
		nodes: n,
		raw: d(t)
	};
}
function x(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
function S(e) {
	let t = s(e), n = l(t.id), r = l(t.tool);
	return !n || !r ? null : {
		id: n,
		tool: r,
		label: l(t.label) || null
	};
}
function C(e) {
	let t = s(e), n = l(t.command_id), r = l(t.tool);
	if (!n || !r || !Number.isSafeInteger(t.sequence)) return null;
	let i = c(t.steps).map(S).filter((e) => e !== null);
	return {
		sequence: Number(t.sequence),
		commandId: n,
		tool: r,
		state: l(t.state, "unknown"),
		steps: i,
		response: t.response === null || t.response === void 0 ? null : d(t.response)
	};
}
function w(e, t) {
	let n = s(e), r = v(n.target);
	if (!r || t && g(r) !== g(t)) throw Error("调试调用回执不属于当前明确目标");
	return {
		target: r,
		items: c(n.items).map(C).filter((e) => e !== null),
		nextBefore: n.next_before === null || n.next_before === void 0 ? null : u(n.next_before),
		gap: n.gap === !0,
		retainedOnly: n.retained_only === !0,
		...l(n.unavailable) ? { unavailable: l(n.unavailable) } : {}
	};
}
function T(e) {
	return e === "immediate" || e === "next_invocation" || e === "reload" ? e : null;
}
function E(e) {
	return e === "memory" || e === "persistent" ? e : null;
}
function D(e) {
	return c(s(e).sources).map((e) => {
		let t = s(e), n = l(t.id), r = l(t.label, n);
		return n ? {
			id: n,
			label: r,
			schema: d(t.schema ?? null),
			schemaComplete: t.schema_complete !== !1,
			omittedSchemaPaths: c(t.omitted_schema_paths).map((e) => l(e)).filter(Boolean),
			writable: t.writable === !0,
			persistence: E(t.persistence),
			applyPolicy: T(t.apply_policy)
		} : null;
	}).filter((e) => e !== null);
}
function O(e, t) {
	let n = s(e), r = l(n.revision), i = l(n.source_id, t);
	return !r || !i || n.value === void 0 ? null : {
		sourceId: i,
		revision: r,
		value: d(n.value),
		writable: n.writable === !0,
		applyPolicy: T(n.apply_policy),
		runtimeApplied: n.runtime_applied === "declared" || n.runtime_applied === "pending" ? n.runtime_applied : null
	};
}
function k(e) {
	let t = s(e), n = s(t.catalog), r = [];
	for (let e of c(n.commands)) {
		let t = l(s(e).id);
		t && r.push({
			key: `command:${t}`,
			kind: "command",
			id: t,
			version: null,
			schema: null,
			available: !0,
			reason: "公开命令未声明输入模式，请填写 JSON"
		});
	}
	for (let e of [...c(n.services), ...c(t.services)]) {
		let t = s(e), n = s(t.service), i = s(t.contract), a = l(t.id) || l(n.id), o = l(t.version) || l(n.version);
		a && o && r.push({
			key: `service:${a}:${o}`,
			kind: "service",
			id: a,
			version: o,
			schema: d(t.inputSchema ?? i.input_schema ?? i.inputSchema ?? null),
			available: t.available !== !1,
			reason: l(t.reason)
		});
	}
	for (let e of c(t.operations)) {
		let t = s(e), n = l(t.id);
		n && r.push({
			key: `operation:${n}`,
			kind: "operation",
			id: n,
			version: null,
			schema: d(t.input_schema ?? null),
			available: !0,
			reason: "服务器操作沿原任务入口执行，返回原任务 ID"
		});
	}
	return r;
}
function A(e) {
	async function t(t, n, r, i = 15e3) {
		let a = e.extensions;
		if (!a) throw new p("宿主未提供公开扩展服务，请升级宿主", "service_unavailable");
		let o = AbortSignal.any([
			e.signal,
			r,
			AbortSignal.timeout(i)
		]);
		o.throwIfAborted();
		let s = await h(a.callService("host.debugger", "1", {
			action: t,
			...n
		}, o), o);
		return o.throwIfAborted(), s;
	}
	async function n(e, n, r, i = 15e3) {
		let a = await t("call", {
			name: `deviceforge.debug_${e}`,
			input: n
		}, r, i), o = s(a.data);
		if (typeof o.state == "string" && o.state.endsWith("_unconfirmed")) throw new p(l(s(s(o.response).error).message, "命令等待结束，真实结果未确认；请查询目标状态，不会自动重试"), l(s(s(o.response).error).code, o.state), a.logId, !0);
		if (typeof o.command_id == "string") {
			let e = l(o.state);
			if (e !== "succeeded") {
				let t = s(s(o.response).error);
				throw new p(l(t.message, `命令状态：${e || "未知"}；没有确认成功，不会自动重试`), l(t.code, e || "result_unconfirmed"), a.logId, e !== "failed");
			}
			if (o.response === void 0) throw new p("成功回执缺少 response", "invalid_receipt", a.logId);
			return {
				data: d(o.response),
				logId: a.logId
			};
		}
		return a;
	}
	return {
		service: t,
		call: n
	};
}
//#endregion
//#region examples/browser-debugger/src/plugin-groups.ts
function j(e) {
	return e.installationId ? "installation:" + e.installationId : "component:" + e.kind + ":" + e.pluginId;
}
var M = (e) => e.name || "未命名插件";
function N(e, t, n) {
	let r = /* @__PURE__ */ new Map();
	for (let e of t) {
		let t = s(e), n = l(t.id);
		if (n) for (let e of c(t.components)) {
			let i = s(e), a = l(i.kind) + ":" + l(i.id);
			r.has(a) && r.get(a)?.id !== n ? r.set(a, null) : r.set(a, {
				id: n,
				name: l(t.name),
				version: l(t.version)
			});
		}
	}
	let i = new Map(n.map((e) => [l(s(e).id), l(s(e).title)])), a = /* @__PURE__ */ new Map();
	for (let t of e) {
		let e = t.kind + ":" + t.pluginId, n = r.get(e), o = [
			n?.name,
			t.kind === "browser" ? i.get(t.pluginId) : "",
			t.name
		].find((e) => e?.trim() && e !== t.pluginId && e !== n?.id), s = n ? "installation:" + n.id : e;
		o && !a.has(s) && a.set(s, o);
	}
	let o = 0;
	return e.map((e) => {
		let t = e.kind + ":" + e.pluginId, n = r.get(t), i = n ? "installation:" + n.id : t;
		return a.has(i) || a.set(i, "未命名插件 " + ++o), {
			...e,
			name: a.get(i),
			...n && {
				installationId: n.id,
				installationVersion: n.version
			}
		};
	});
}
function P(e, t) {
	let n = /* @__PURE__ */ new Map();
	for (let t of e) {
		let e = j(t), r = n.get(e) ?? [];
		r.push(t), n.set(e, r);
	}
	return [...n].map(([e, n]) => {
		let r = n[0], i = [...new Set(n.flatMap((e) => e.instanceId ? [e.instanceId] : []))], a = t && i.includes(t) ? t : i.length === 1 ? i[0] : null;
		function o(e) {
			return n.filter((t) => !t.instanceId || t.instanceId === e).sort((e, t) => Number(e.kind === "server") - Number(t.kind === "server"));
		}
		return {
			key: e,
			name: M(r),
			version: r.installationVersion || r.version,
			components: n,
			windows: i,
			preferred: a,
			members: o
		};
	});
}
function F(e) {
	return JSON.stringify(e.map(g).sort());
}
//#endregion
//#region frontend/plugins/business-kit/src/react/control.ts
function I(e, t) {
	let n = e["data-df-control-id"]?.trim(), r = e["data-df-title"]?.trim() || typeof t == "string" && t.trim(), i = {};
	"data-df-public" in e && !n && (i["data-df-public"] = void 0), n && (i["data-df-control-id"] = n), r && (i["data-df-title"] = r), e["data-df-search"] === "off" && (i["data-df-search"] = "off"), n && String(e["data-df-public"]) === "true" && (i["data-df-public"] = "true");
	for (let t of [
		"data-df-keywords",
		"data-df-group",
		"data-df-description"
	]) e[t] && (i[t] = e[t]);
	let a = e["data-df-priority"];
	return a !== void 0 && String(a).trim() && Number.isFinite(Number(a)) && (i["data-df-priority"] = a), i;
}
function L(e) {
	return e["aria-label"] ?? (e["aria-labelledby"] ? void 0 : e["data-df-title"] || e.placeholder || e.title || "搜索");
}
//#endregion
//#region frontend/node_modules/@radix-ui/react-compose-refs/dist/index.mjs
var R = Object.defineProperty, z = (e, t) => R(e, "name", {
	value: t,
	configurable: !0
});
function B(e, t) {
	if (typeof e == "function") return e(t);
	e != null && (e.current = t);
}
z(B, "setRef");
function ee(...e) {
	return (t) => {
		let n = !1, r = e.map((e) => {
			let r = B(e, t);
			return !n && typeof r == "function" && (n = !0), r;
		});
		if (n) return () => {
			for (let t = 0; t < r.length; t++) {
				let n = r[t];
				typeof n == "function" ? n() : B(e[t], null);
			}
		};
	};
}
z(ee, "composeRefs");
function te(...t) {
	return e.useCallback(ee(...t), t);
}
z(te, "useComposedRefs");
//#endregion
//#region frontend/node_modules/@radix-ui/react-slot/dist/index.mjs
var V = Object.defineProperty, H = (e, t) => V(e, "name", {
	value: t,
	configurable: !0
});
// @__NO_SIDE_EFFECTS__
function ne(t) {
	let n = e.forwardRef((n, r) => {
		let { children: i, ...a } = n, o = null, s = !1, c = [];
		i = pe(i), e.Children.forEach(i, (e) => {
			if (le(e)) {
				s = !0;
				let t = e, n = "child" in t.props ? t.props.child : t.props.children;
				for (; de(n) && typeof _e == "function";) n = _e(n._payload);
				o = oe(t, n), c.push(o?.props?.children);
			} else c.push(e);
		}), o ? o = e.cloneElement(o, void 0, c) : !s && e.Children.count(i) === 1 && e.isValidElement(i) && (o = i);
		let l = o ? ce(o) : void 0, u = te(r, l);
		if (!o) {
			if (i || i === 0) throw Error(s ? ge(t) : he(t));
			return i;
		}
		let d = se(a, o.props ?? {});
		return o.type !== e.Fragment && (d.ref = r ? u : l), e.cloneElement(o, d);
	});
	return n.displayName = `${t}.Slot`, n;
}
H(ne, "createSlot");
var re = /* @__PURE__ */ ne("Slot"), ie = Symbol.for("radix.slottable");
// @__NO_SIDE_EFFECTS__
function ae(e) {
	let t = /* @__PURE__ */ H((e) => "child" in e ? e.children(e.child) : e.children, "Slottable");
	return t.displayName = `${e}.Slottable`, t.__radixId = ie, t;
}
H(ae, "createSlottable");
var oe = /* @__PURE__ */ H((t, n) => "child" in t.props ? e.isValidElement(n) ? e.cloneElement(n, void 0, t.props.children(n.props.children)) : null : e.isValidElement(n) ? n : null, "getSlottableElementFromSlottable");
function se(e, t) {
	let n = { ...t };
	for (let r in t) {
		let i = e[r], a = t[r];
		/^on[A-Z]/.test(r) ? i && a ? n[r] = (...e) => {
			let t = a(...e);
			return i(...e), t;
		} : i && (n[r] = i) : r === "style" ? n[r] = {
			...i,
			...a
		} : r === "className" ? n[r] = [i, a].filter(Boolean).join(" ") : r === "aria-describedby" && (n[r] = me(a, i));
	}
	return {
		...e,
		...n
	};
}
H(se, "mergeProps");
function ce(e) {
	let t = Object.getOwnPropertyDescriptor(e.props, "ref")?.get, n = t && "isReactWarning" in t && t.isReactWarning;
	return n ? e.ref : (t = Object.getOwnPropertyDescriptor(e, "ref")?.get, n = t && "isReactWarning" in t && t.isReactWarning, n ? e.props.ref : e.props.ref || e.ref);
}
H(ce, "getElementRef");
function le(t) {
	return e.isValidElement(t) && typeof t.type == "function" && "__radixId" in t.type && t.type.__radixId === ie;
}
H(le, "isSlottable");
var ue = Symbol.for("react.lazy");
function de(e) {
	return typeof e == "object" && !!e && "$$typeof" in e && e.$$typeof === ue && "_payload" in e && fe(e._payload);
}
H(de, "isLazyComponent");
function fe(e) {
	return typeof e == "object" && !!e && "then" in e;
}
H(fe, "isPromiseLike");
function pe(e) {
	let t = e;
	for (; de(t) && typeof _e == "function";) t = _e(t._payload);
	return t;
}
H(pe, "useUnwrappedLazy");
function me(...e) {
	let t = /* @__PURE__ */ new Set();
	for (let n of e) if (typeof n == "string") for (let e of String(n).trim().split(/\s+/)) e && t.add(e);
	return t.size > 0 ? Array.from(t).join(" ") : void 0;
}
H(me, "concatAriaDescribedby");
var he = /* @__PURE__ */ H((e) => `${e} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`, "createSlotError"), ge = /* @__PURE__ */ H((e) => `${e} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`, "createSlottableError"), _e = e.use, ve = {
	choice: "transition-[background-color,border-color,color,box-shadow,opacity] duration-150 ease-out enabled:active:opacity-75 motion-reduce:transition-none",
	field: "transition-[border-color,background-color,box-shadow,color] duration-150 ease-out enabled:hover:not-focus-visible:not-aria-invalid:border-ring/60 motion-reduce:transition-none",
	item: "transition-colors duration-100 ease-out motion-reduce:transition-none",
	check: "motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-150",
	panel: "motion-safe:data-[state=active]:animate-in motion-safe:fade-in motion-safe:duration-150"
};
function ye({ asChild: e = !1, ...t }) {
	return /* @__PURE__ */ i(e ? re : "button", {
		"data-feedback": "press",
		...t,
		...I(t, t["aria-label"] ?? t.children)
	});
}
//#endregion
//#region frontend/plugins/business-kit/src/react/action-face.tsx
function be(e, t, n, o = t) {
	return {
		"data-shape": (e === "link" || e === "stub") && !t ? "pill" : e,
		children: /* @__PURE__ */ a(r, { children: [o && /* @__PURE__ */ i("span", {
			"aria-hidden": !0,
			className: "studio-action-symbol",
			children: o
		}), /* @__PURE__ */ i("span", { children: n })] })
	};
}
//#endregion
//#region frontend/src/components/StudioControls/index.tsx
var xe = {
	close: "M6 6L18 18M6 18L18 6",
	down: "M5 9L12 16L19 9",
	pulse: "M2 12H7L10 4L14 20L17 12H22",
	check: "M4 12L10 18L20 6",
	browser: "M2 4H22V17H2ZM12 17V21M8 21H16",
	server: "M3 3H21V10H3ZM3 14H21V21H3ZM7 6.5H8M7 17.5H8",
	search: "M20 20L16 16M18 10.5A7.5 7.5 0 1 1 3 10.5A7.5 7.5 0 1 1 18 10.5",
	refresh: "M20 10A8 8 0 1 0 19 16M20 4V10H14",
	play: "M6 4L19 12L6 20Z",
	error: "M12 7V13M12 17H12.01M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12",
	pending: "M12 6V12L16 14M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12",
	arrow: "M4 12H20M14 6L20 12L14 18",
	layers: "M2 7L12 2L22 7L12 12ZM2 12L12 17L22 12M2 17L12 22L22 17"
};
function U({ name: e, size: t = 15 }) {
	return /* @__PURE__ */ i("svg", {
		"aria-hidden": "true",
		className: "shrink-0",
		width: t,
		height: t,
		viewBox: "0 0 24 24",
		fill: "none",
		stroke: "currentColor",
		strokeWidth: 1.9,
		strokeLinecap: "round",
		strokeLinejoin: "round",
		children: /* @__PURE__ */ i("path", { d: xe[e] })
	});
}
function Se(e) {
	return /* @__PURE__ */ a("span", {
		className: "relative inline-grid size-5 shrink-0 place-items-center",
		children: [/* @__PURE__ */ i("input", {
			...e,
			type: "checkbox",
			className: "peer absolute inset-0 size-full cursor-pointer appearance-none rounded-md [corner-shape:squircle] border border-[var(--text-muted)] bg-[var(--surface-card)] checked:border-[var(--studio-control-ink)] checked:bg-[var(--studio-control-ink)] enabled:hover:ring-2 enabled:hover:ring-[var(--ring)]/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] enabled:active:opacity-75 disabled:cursor-not-allowed disabled:opacity-50 motion-safe:transition-colors forced-colors:appearance-auto"
		}), /* @__PURE__ */ i("span", {
			className: "pointer-events-none relative hidden text-[color:var(--studio-control-on-ink)] peer-checked:inline-flex forced-colors:invisible",
			children: /* @__PURE__ */ i(U, { name: "check" })
		})]
	});
}
function Ce({ children: e, className: t = "", tone: n = "secondary", shape: r = "pill", icon: a, ...o }) {
	return /* @__PURE__ */ i(ye, {
		type: "button",
		...o,
		"data-tone": n,
		"data-density": "compact",
		className: `studio-action-button inline-flex shrink-0 items-center justify-center text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] enabled:active:opacity-75 disabled:cursor-not-allowed disabled:opacity-50 ${t}`,
		...be(n === "quiet" ? "pill" : r, a, e)
	});
}
function W({ variant: e = "quiet", className: t = "", ...n }) {
	let r = {
		quiet: "inline-flex items-center justify-center gap-2 min-h-8 px-2 text-[13px] font-medium rounded-lg hover:bg-[var(--studio-selected)]",
		chrome: "shrink-0 rounded-lg px-2 py-1.5 text-[13px] hover:bg-[var(--studio-divider)] hover:text-[color:var(--studio-lime)]",
		row: "w-full text-left enabled:hover:bg-[var(--surface-hover)] aria-pressed:bg-[var(--studio-selected)] focus-visible:-outline-offset-2!",
		handle: "touch-none select-none",
		icon: "inline-grid size-8 shrink-0 place-items-center rounded-full text-[color:var(--text-muted)] hover:bg-[var(--studio-action-soft)] hover:text-[color:var(--destructive)]"
	}[e];
	return /* @__PURE__ */ i(ye, {
		type: "button",
		...n,
		className: `${ve.choice} ${r} disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--ring)] ${t}`
	});
}
var we = "min-w-0 min-h-9 rounded-xl [corner-shape:squircle] border border-[var(--hairline)] bg-[var(--surface-chrome)] px-3 py-1.5 text-[13px] text-[color:var(--foreground)] enabled:hover:border-[var(--text-muted)] focus-visible:outline-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50 motion-safe:transition-colors";
function Te({ className: e = "", ...t }) {
	return /* @__PURE__ */ i("input", {
		...t,
		className: `${we} ${e}`
	});
}
function Ee({ className: e = "", ...t }) {
	return /* @__PURE__ */ i("textarea", {
		...t,
		className: `${we} resize-y leading-relaxed ${e}`
	});
}
function G({ className: e = "", chrome: t, ...n }) {
	return /* @__PURE__ */ a("span", {
		className: `relative inline-flex min-w-0 max-w-full items-center ${e}`,
		children: [/* @__PURE__ */ i("select", {
			...n,
			className: `${we} w-full cursor-pointer appearance-none truncate pr-9! forced-colors:appearance-auto ${t ? "bg-[var(--studio-divider)]! text-[color:var(--studio-white)]! border-transparent!" : ""}`
		}), /* @__PURE__ */ i("span", {
			className: "pointer-events-none absolute right-2 inline-grid size-5 place-items-center rounded-full bg-[var(--studio-control-ink)] text-[color:var(--studio-control-on-ink)] forced-colors:hidden",
			children: /* @__PURE__ */ i(U, {
				name: "down",
				size: 13
			})
		})]
	});
}
function De({ id: e, title: t, status: n, online: r, icon: o, compact: s = !1 }) {
	return /* @__PURE__ */ a("div", {
		className: "studio-signal-title",
		"data-compact": s,
		children: [
			/* @__PURE__ */ i("svg", {
				"aria-hidden": "true",
				viewBox: "0 0 76 54",
				preserveAspectRatio: "none",
				className: "studio-shoulder",
				children: /* @__PURE__ */ i("path", {
					fill: "currentColor",
					d: "M0 0V54C16 54 24 54 30 45C36 36 40 18 46 9C52 0 60 0 76 0Z"
				})
			}),
			/* @__PURE__ */ a("h1", {
				id: e,
				className: "flex items-center gap-2 text-[17px] font-semibold",
				children: [/* @__PURE__ */ i("span", {
					className: "text-[color:var(--studio-lime)]",
					children: o
				}), t]
			}),
			/* @__PURE__ */ a("span", {
				role: "status",
				className: "flex items-center gap-2 text-xs",
				children: [/* @__PURE__ */ i("span", {
					"aria-hidden": "true",
					className: `${r ? "bg-[var(--studio-lime)]" : "bg-[var(--studio-muted)]"} size-2 rounded-full motion-safe:transition-colors`
				}), n]
			})
		]
	});
}
function Oe({ value: e, selected: t }) {
	return /* @__PURE__ */ i("span", {
		className: "studio-sequence",
		"data-selected": t,
		children: /* @__PURE__ */ a("span", { children: ["#", e] })
	});
}
function ke() {
	return /* @__PURE__ */ a("svg", {
		"aria-hidden": "true",
		className: "w-44 max-w-full text-[color:var(--text-muted)]",
		viewBox: "0 0 180 64",
		fill: "none",
		children: [
			/* @__PURE__ */ i("path", {
				d: "M3 32H177",
				stroke: "currentColor",
				strokeDasharray: "2 5",
				strokeWidth: "2"
			}),
			/* @__PURE__ */ i("path", {
				d: "M90 2C114 2 121 9 121 32S114 62 90 62S59 55 59 32S66 2 90 2Z",
				fill: "var(--studio-black)"
			}),
			/* @__PURE__ */ i("path", {
				d: "M68 32H80L86 19L94 45L100 32H112",
				stroke: "var(--studio-lime)",
				strokeWidth: "3",
				strokeLinejoin: "round",
				strokeLinecap: "round"
			})
		]
	});
}
function Ae({ label: e, icon: t, children: n }) {
	return /* @__PURE__ */ a("div", {
		className: "studio-focus-strip",
		children: [
			/* @__PURE__ */ i("span", {
				className: "studio-focus-mark",
				children: t
			}),
			/* @__PURE__ */ i("strong", {
				className: "min-w-0 truncate text-sm",
				title: e,
				children: e
			}),
			/* @__PURE__ */ i("span", {
				"aria-hidden": "true",
				className: "studio-trace-line"
			}),
			n
		]
	});
}
function je({ selected: e, children: t }) {
	return /* @__PURE__ */ i("article", {
		"data-selected": e,
		className: "studio-choice-row flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 motion-safe:transition-colors",
		children: t
	});
}
function Me({ title: e, count: t, compact: n, expanded: o, onToggle: s, tools: c, children: l, action: u }) {
	let d = /* @__PURE__ */ a(r, { children: [
		/* @__PURE__ */ i(U, {
			name: "layers",
			size: 19
		}),
		e,
		/* @__PURE__ */ i("span", {
			className: "studio-queue-count",
			children: String(t).padStart(2, "0")
		})
	] });
	return /* @__PURE__ */ a("aside", {
		className: "studio-queue",
		"data-compact": n,
		"aria-label": e,
		children: [
			/* @__PURE__ */ a("div", {
				className: "flex items-center gap-1",
				children: [n ? /* @__PURE__ */ a(W, {
					"aria-expanded": o,
					onClick: s,
					children: [d, /* @__PURE__ */ i("span", {
						className: o ? "" : "rotate-180",
						children: /* @__PURE__ */ i(U, { name: "down" })
					})]
				}) : /* @__PURE__ */ i("h3", {
					className: "mr-auto flex items-center gap-2 text-base font-semibold",
					children: d
				}), c]
			}),
			(!n || o) && /* @__PURE__ */ i("div", {
				className: "studio-queue-body",
				children: l
			}),
			u
		]
	});
}
function Ne({ index: e, label: t, onRemove: n }) {
	return /* @__PURE__ */ a("div", {
		className: "studio-queue-item",
		children: [/* @__PURE__ */ i("span", {
			className: "studio-queue-pin",
			children: String(e + 1).padStart(2, "0")
		}), /* @__PURE__ */ a("div", {
			className: "flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-xl [corner-shape:squircle] bg-[var(--surface-card)] py-2 pl-4 pr-2",
			children: [/* @__PURE__ */ i("span", {
				className: "min-w-0 flex-1 break-all text-[13px] font-semibold",
				children: t
			}), /* @__PURE__ */ i(W, {
				variant: "icon",
				"aria-label": `移除 ${t}`,
				onClick: n,
				children: /* @__PURE__ */ i(U, { name: "close" })
			})]
		})]
	});
}
var Pe = {
	blue: "bg-[var(--studio-tag-blue-bg,#e6f2fc)] text-[color:var(--studio-tag-blue-ink,#235c86)]",
	violet: "bg-[var(--studio-tag-violet-bg,#f0ebfa)] text-[color:var(--studio-tag-violet-ink,#66409b)]",
	neutral: "bg-[var(--muted)] text-[color:var(--text-muted)]"
};
function Fe({ children: e, tone: t = "neutral", icon: n }) {
	return /* @__PURE__ */ a("span", {
		"data-slot": "studio-tag",
		className: `${Pe[t]} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] px-1.5 py-px text-[11px] font-medium leading-[18px]`,
		children: [n, e]
	});
}
var Ie = {
	neutral: "text-[color:var(--text-muted)]",
	success: "text-[color:var(--success)]",
	warning: "text-[color:var(--warning)]",
	error: "text-[color:var(--destructive)]"
};
function Le({ children: e, tone: t }) {
	return /* @__PURE__ */ a("span", {
		"data-slot": "studio-status",
		className: `${Ie[t]} inline-flex shrink-0 items-center gap-1.5 text-xs font-medium`,
		children: [/* @__PURE__ */ i("span", {
			"aria-hidden": "true",
			className: "size-1.5 rounded-full bg-current"
		}), e]
	});
}
function Re({ children: e, className: t = "", ...n }) {
	return /* @__PURE__ */ i("button", {
		type: "button",
		...n,
		"data-slot": "studio-tab",
		"data-label": typeof e == "string" ? e : void 0,
		className: `${ve.choice} relative isolate inline-grid before:invisible before:col-start-1 before:row-start-1 before:text-xl before:font-bold before:content-[attr(data-label)] h-9 shrink-0 place-items-center whitespace-nowrap text-[color:var(--studio-legend)] hover:text-[color:var(--studio-black)] ${t}`,
		children: /* @__PURE__ */ i("span", {
			className: `transition-[color,font-size] duration-150 ${n["aria-pressed"] === !0 ? "relative text-xl font-bold text-[color:var(--studio-black)] before:absolute before:inset-x-0 before:bottom-1.5 before:-z-10 before:h-2 before:bg-[var(--studio-lime)]" : "text-[15px] font-medium"} col-start-1 row-start-1 leading-9`,
			children: e
		})
	});
}
var ze = [
	ve.choice,
	"relative inline-flex h-8 flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-none border-0 px-4 py-0 text-[13px] font-semibold",
	"first:pl-3 last:pr-3 [&:not(:first-child)]:-ml-2",
	"first:[clip-path:polygon(0_0,100%_0,calc(100%_-_11px)_100%,0_100%)]",
	"[&:not(:first-child):not(:last-child)]:[clip-path:polygon(11px_0,100%_0,calc(100%_-_11px)_100%,0_100%)]",
	"last:[clip-path:polygon(11px_0,100%_0,100%_100%,0_100%)] only:[clip-path:none]",
	"bg-[var(--studio-action-soft)] text-[color:var(--text-strong)] hover:bg-[var(--studio-selected)] disabled:cursor-not-allowed disabled:opacity-50",
	"data-[state=active]:bg-[var(--studio-control-ink)] data-[state=active]:text-[color:var(--studio-control-on-ink)]",
	"focus-visible:ring-0 focus-visible:after:absolute focus-visible:after:inset-x-4 focus-visible:after:bottom-0.5 focus-visible:after:h-0.5 focus-visible:after:bg-current"
].join(" ");
function Be({ children: e, active: t }) {
	return /* @__PURE__ */ i("span", {
		className: `${t ? "bg-white/15" : "bg-[var(--studio-white)]"} min-w-5 rounded-[2px] px-1 text-center font-mono text-xs font-medium leading-[18px] tabular-nums`,
		children: e
	});
}
function Ve({ label: e, options: n, value: r, onChange: a, roomy: o = !1, ...s }) {
	return /* @__PURE__ */ i("div", {
		...I(s, e),
		"data-slot": "studio-segments",
		role: "group",
		"aria-label": e,
		className: o ? "flex w-full max-w-[310px] overflow-x-auto" : "inline-flex max-w-full overflow-x-auto",
		children: n.map((e) => /* @__PURE__ */ t("button", {
			...I(e, e.label),
			key: e.value,
			type: "button",
			disabled: e.disabled,
			"aria-pressed": r === e.value,
			"data-state": r === e.value ? "active" : "inactive",
			className: `${ze} ${o ? "grow! basis-0! min-w-max" : ""}`,
			onClick: () => a(e.value)
		}, e.label, e.count !== void 0 && /* @__PURE__ */ i(Be, {
			active: r === e.value,
			children: e.count
		})))
	});
}
function He({ className: e = "", ...t }) {
	return /* @__PURE__ */ a("label", {
		"data-slot": "studio-search",
		className: `motion-safe:transition-[box-shadow,color,background-color] motion-safe:duration-150 hover:bg-studio-selected focus-within:bg-card focus-within:text-foreground flex min-h-9 min-w-0 items-center gap-2 rounded-lg bg-[var(--surface-chrome)] px-3 text-[color:var(--text-muted)] focus-within:ring-2 focus-within:ring-[var(--ring)] ${e}`,
		children: [/* @__PURE__ */ i(U, {
			name: "search",
			size: 16
		}), /* @__PURE__ */ i("input", {
			type: "search",
			...t,
			...I(t, L(t)),
			"aria-label": L(t),
			className: "min-w-0 flex-1 bg-transparent py-1.5 outline-none text-[13px] text-[color:var(--foreground)] placeholder:text-[color:var(--text-muted)]"
		})]
	});
}
function Ue({ children: e, className: t = "", ...n }) {
	return /* @__PURE__ */ i(ye, {
		type: "button",
		...n,
		className: `${ve.choice} inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl [corner-shape:squircle] bg-[var(--studio-control-ink)] px-4 py-2 text-sm font-semibold text-[color:var(--studio-control-on-ink)] enabled:hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:cursor-not-allowed disabled:opacity-50 ${t}`,
		children: e
	});
}
//#endregion
//#region examples/browser-debugger/src/geometry.ts
var We = (e, t, n) => Math.max(t, Math.min(e, Math.max(t, n)));
function Ge(e, t) {
	let n = Math.min(16, t.width / 20, t.height / 20), r = We(e.width, Math.min(640, t.width - n * 2), t.width - n * 2), i = We(e.height, Math.min(420, t.height - n * 2), t.height - n * 2);
	return {
		width: r,
		height: i,
		x: We(e.x, n, t.width - n - r),
		y: We(e.y, n, t.height - n - i)
	};
}
function Ke(e) {
	return Ge({
		x: e.width >= 1280 ? (e.width - 1200) / 2 : 16,
		y: e.width >= 1280 ? 48 : 40,
		width: e.width >= 1280 ? 1200 : e.width - 32,
		height: e.width >= 1280 ? 704 : 688
	}, e);
}
function qe(e, t) {
	let n = Ge(e, t), r = Math.min(16, t.width / 20, t.height / 20), i = t.width - n.x - n.width, a = t.height - n.y - n.height;
	return {
		...n,
		x: n.x <= 24 && n.x <= i ? r : i <= 24 ? t.width - r - n.width : n.x,
		y: n.y <= 24 && n.y <= a ? r : a <= 24 ? t.height - r - n.height : n.y
	};
}
function Je(e, t, n, r) {
	let i = n ? 32 : 8;
	return Ge({
		...e,
		width: e.width + (t === "ArrowRight" ? i : t === "ArrowLeft" ? -i : 0),
		height: e.height + (t === "ArrowDown" ? i : t === "ArrowUp" ? -i : 0)
	}, r);
}
function Ye(e, t, n, r, i = []) {
	let a = Math.min(16, n.width / 20), o = Math.max(a, Math.min(40, n.height / 5)), s = {
		x: r ? e + 24 < n.width / 2 ? a : Math.max(a, n.width - 48 - a) : We(e, a, n.width - 48 - a),
		y: We(t, a, n.height - 48 - o)
	}, c = i.filter((e) => Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.width) && Number.isFinite(e.height) && e.width > 0 && e.height > 0 && e.x < s.x + 56 && e.x + e.width + 8 > s.x).map((e) => ({
		start: e.y - 56,
		end: e.y + e.height + 8
	})).sort((e, t) => e.start - t.start), l = [];
	for (let e of c) {
		let t = l.at(-1);
		t && e.start < t.end ? t.end = Math.max(t.end, e.end) : l.push({ ...e });
	}
	let u = l.find((e) => s.y > e.start && s.y < e.end);
	if (!u) return s;
	let d = [u.start, u.end].filter((e) => e >= a && e <= n.height - 48 - o).sort((e, t) => Math.abs(e - s.y) - Math.abs(t - s.y) || e - t);
	return d[0] === void 0 ? s : {
		...s,
		y: d[0]
	};
}
//#endregion
//#region examples/browser-debugger/src/ball-obstacles.ts
var Xe = "[data-deviceforge-debugger]", Ze = "button,input:not([type=\"hidden\"]),select,textarea,a[href],summary,[role=\"button\"],[role=\"tab\"],[role=\"checkbox\"],[role=\"switch\"],[role=\"combobox\"],[contenteditable=\"true\"]", Qe = "p,h1,h2,h3,h4,h5,h6,[role=\"heading\"],dt,dd,label,output,th,td,pre";
function $e(e, t) {
	let n = e.defaultView;
	if (!n) return [];
	let r = [];
	for (let i of e.querySelectorAll(`${Ze},${Qe}`)) {
		if (i.closest(`${Xe},[hidden],[inert],[aria-hidden="true"]`) || i.matches("pre") && i.closest("details:not([open])") || !i.matches(Ze) && !i.textContent?.trim()) continue;
		let e = i.getBoundingClientRect();
		if (e.width <= 0 || e.height <= 0 || e.right + 8 <= t || e.left >= t + 56 || e.bottom <= 0 || e.top >= n.innerHeight) continue;
		let a = n.getComputedStyle(i);
		a.visibility !== "hidden" && a.visibility !== "collapse" && a.display !== "none" && r.push({
			x: e.x,
			y: e.y,
			width: e.width,
			height: e.height
		});
	}
	return r;
}
function et(e, t) {
	let n = e.defaultView;
	if (!n) return () => {};
	let r = null, i = !1, a = () => {
		i || r !== null || (r = n.requestAnimationFrame(() => {
			r = null, i || t();
		}));
	}, o = new n.MutationObserver((e) => {
		e.some((e) => !(e.target instanceof n.Element ? e.target : e.target.parentElement)?.closest(Xe)) && a();
	});
	return o.observe(e.documentElement, {
		childList: !0,
		characterData: !0,
		subtree: !0,
		attributes: !0,
		attributeFilter: [
			"class",
			"style",
			"hidden",
			"inert",
			"aria-hidden",
			"data-state",
			"open"
		]
	}), e.addEventListener("scroll", a, !0), n.addEventListener("resize", a), a(), () => {
		i || (i = !0, o.disconnect(), e.removeEventListener("scroll", a, !0), n.removeEventListener("resize", a), r !== null && n.cancelAnimationFrame(r), r = null);
	};
}
//#endregion
//#region examples/browser-debugger/src/style.ts
var tt = "/*! tailwindcss v4.3.3 | MIT License | https://tailwindcss.com */\n@layer properties;\n@scope ([data-deviceforge-debugger]) {\n  .\\[container-type\\:inline-size\\] {\n    container-type: inline-size;\n  }\n  .pointer-events-none {\n    pointer-events: none;\n  }\n  .collapse {\n    visibility: collapse;\n  }\n  .visible {\n    visibility: visible;\n  }\n  .sr-only {\n    position: absolute;\n    width: 1px;\n    height: 1px;\n    padding: 0;\n    margin: -1px;\n    overflow: hidden;\n    clip-path: inset(50%);\n    white-space: nowrap;\n    border-width: 0;\n  }\n  .absolute {\n    position: absolute;\n  }\n  .fixed {\n    position: fixed;\n  }\n  .relative {\n    position: relative;\n  }\n  .sticky {\n    position: sticky;\n  }\n  .inset-0 {\n    inset: 0px;\n  }\n  .top-0 {\n    top: 0px;\n  }\n  .top-\\[var\\(--df-y\\)\\] {\n    top: var(--df-y);\n  }\n  .right-0 {\n    right: 0px;\n  }\n  .right-2 {\n    right: calc(0.25rem * 2);\n  }\n  .bottom-0 {\n    bottom: 0px;\n  }\n  .bottom-6 {\n    bottom: calc(0.25rem * 6);\n  }\n  .left-0 {\n    left: 0px;\n  }\n  .left-1\\/2 {\n    left: calc(1 / 2 * 100%);\n  }\n  .left-\\[var\\(--df-x\\)\\] {\n    left: var(--df-x);\n  }\n  .isolate {\n    isolation: isolate;\n  }\n  .z-\\[2147483000\\] {\n    z-index: 2147483000;\n  }\n  .z-\\[2147483001\\] {\n    z-index: 2147483001;\n  }\n  .order-last {\n    order: 9999;\n  }\n  .col-start-1 {\n    grid-column-start: 1;\n  }\n  .row-start-1 {\n    grid-row-start: 1;\n  }\n  .container {\n    width: 100%;\n    @media (width >= 40rem) {\n      max-width: 40rem;\n    }\n    @media (width >= 48rem) {\n      max-width: 48rem;\n    }\n    @media (width >= 64rem) {\n      max-width: 64rem;\n    }\n    @media (width >= 80rem) {\n      max-width: 80rem;\n    }\n    @media (width >= 96rem) {\n      max-width: 96rem;\n    }\n  }\n  .mx-4 {\n    margin-inline: calc(0.25rem * 4);\n  }\n  .my-2 {\n    margin-block: calc(0.25rem * 2);\n  }\n  .mt-0\\.5 {\n    margin-top: calc(0.25rem * 0.5);\n  }\n  .mt-1 {\n    margin-top: 0.25rem;\n  }\n  .mt-2 {\n    margin-top: calc(0.25rem * 2);\n  }\n  .mt-3 {\n    margin-top: calc(0.25rem * 3);\n  }\n  .mt-4 {\n    margin-top: calc(0.25rem * 4);\n  }\n  .mr-3 {\n    margin-right: calc(0.25rem * 3);\n  }\n  .mr-auto {\n    margin-right: auto;\n  }\n  .mb-3 {\n    margin-bottom: calc(0.25rem * 3);\n  }\n  .mb-4 {\n    margin-bottom: calc(0.25rem * 4);\n  }\n  .ml-auto {\n    margin-left: auto;\n  }\n  .block {\n    display: block;\n  }\n  .flex {\n    display: flex;\n  }\n  .grid {\n    display: grid;\n  }\n  .hidden {\n    display: none;\n  }\n  .inline-flex {\n    display: inline-flex;\n  }\n  .inline-grid {\n    display: inline-grid;\n  }\n  .table {\n    display: table;\n  }\n  .size-1\\.5 {\n    width: calc(0.25rem * 1.5);\n    height: calc(0.25rem * 1.5);\n  }\n  .size-2 {\n    width: calc(0.25rem * 2);\n    height: calc(0.25rem * 2);\n  }\n  .size-5 {\n    width: calc(0.25rem * 5);\n    height: calc(0.25rem * 5);\n  }\n  .size-6 {\n    width: calc(0.25rem * 6);\n    height: calc(0.25rem * 6);\n  }\n  .size-7 {\n    width: calc(0.25rem * 7);\n    height: calc(0.25rem * 7);\n  }\n  .size-8 {\n    width: calc(0.25rem * 8);\n    height: calc(0.25rem * 8);\n  }\n  .size-12 {\n    width: calc(0.25rem * 12);\n    height: calc(0.25rem * 12);\n  }\n  .size-full {\n    width: 100%;\n    height: 100%;\n  }\n  .size-px {\n    width: 1px;\n    height: 1px;\n  }\n  .h-8 {\n    height: calc(0.25rem * 8);\n  }\n  .h-9 {\n    height: calc(0.25rem * 9);\n  }\n  .h-\\[var\\(--df-height\\)\\] {\n    height: var(--df-height);\n  }\n  .h-full {\n    height: 100%;\n  }\n  .max-h-28 {\n    max-height: calc(0.25rem * 28);\n  }\n  .max-h-64 {\n    max-height: calc(0.25rem * 64);\n  }\n  .max-h-72 {\n    max-height: calc(0.25rem * 72);\n  }\n  .max-h-80 {\n    max-height: calc(0.25rem * 80);\n  }\n  .min-h-0 {\n    min-height: 0px;\n  }\n  .min-h-8 {\n    min-height: calc(0.25rem * 8);\n  }\n  .min-h-9 {\n    min-height: calc(0.25rem * 9);\n  }\n  .min-h-10 {\n    min-height: calc(0.25rem * 10);\n  }\n  .min-h-12 {\n    min-height: calc(0.25rem * 12);\n  }\n  .min-h-20 {\n    min-height: calc(0.25rem * 20);\n  }\n  .min-h-24 {\n    min-height: calc(0.25rem * 24);\n  }\n  .min-h-28 {\n    min-height: calc(0.25rem * 28);\n  }\n  .min-h-40 {\n    min-height: calc(0.25rem * 40);\n  }\n  .min-h-44 {\n    min-height: calc(0.25rem * 44);\n  }\n  .min-h-64 {\n    min-height: calc(0.25rem * 64);\n  }\n  .min-h-80 {\n    min-height: calc(0.25rem * 80);\n  }\n  .min-h-\\[65px\\] {\n    min-height: 65px;\n  }\n  .w-44 {\n    width: calc(0.25rem * 44);\n  }\n  .w-\\[42\\%\\] {\n    width: 42%;\n  }\n  .w-\\[136px\\] {\n    width: 136px;\n  }\n  .w-\\[var\\(--df-width\\)\\] {\n    width: var(--df-width);\n  }\n  .w-full {\n    width: 100%;\n  }\n  .max-w-24 {\n    max-width: calc(0.25rem * 24);\n  }\n  .max-w-\\[45\\%\\] {\n    max-width: 45%;\n  }\n  .max-w-\\[48\\%\\] {\n    max-width: 48%;\n  }\n  .max-w-\\[310px\\] {\n    max-width: 310px;\n  }\n  .max-w-full {\n    max-width: 100%;\n  }\n  .max-w-xl {\n    max-width: 36rem;\n  }\n  .min-w-0 {\n    min-width: 0px;\n  }\n  .min-w-5 {\n    min-width: calc(0.25rem * 5);\n  }\n  .min-w-28 {\n    min-width: calc(0.25rem * 28);\n  }\n  .min-w-32 {\n    min-width: calc(0.25rem * 32);\n  }\n  .min-w-40 {\n    min-width: calc(0.25rem * 40);\n  }\n  .min-w-max {\n    min-width: max-content;\n  }\n  .flex-1 {\n    flex: 1;\n  }\n  .flex-none {\n    flex: none;\n  }\n  .shrink-0 {\n    flex-shrink: 0;\n  }\n  .grow\\! {\n    flex-grow: 1 !important;\n  }\n  .basis-0\\! {\n    flex-basis: 0px !important;\n  }\n  .-translate-x-1\\/2 {\n    --tw-translate-x: calc(calc(1 / 2 * 100%) * -1);\n    translate: var(--tw-translate-x) var(--tw-translate-y);\n  }\n  .rotate-180 {\n    rotate: 180deg;\n  }\n  .cursor-pointer {\n    cursor: pointer;\n  }\n  .cursor-se-resize {\n    cursor: se-resize;\n  }\n  .touch-none {\n    touch-action: none;\n  }\n  .resize {\n    resize: both;\n  }\n  .resize-y {\n    resize: vertical;\n  }\n  .list-inside {\n    list-style-position: inside;\n  }\n  .list-disc {\n    list-style-type: disc;\n  }\n  .appearance-none {\n    appearance: none;\n  }\n  .grid-cols-1 {\n    grid-template-columns: repeat(1, minmax(0, 1fr));\n  }\n  .grid-cols-2 {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n  .grid-cols-\\[100px_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: 100px minmax(0,1fr);\n  }\n  .grid-cols-\\[224px_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: 224px minmax(0,1fr);\n  }\n  .grid-cols-\\[minmax\\(0\\,1\\.4fr\\)_minmax\\(230px\\,1fr\\)\\] {\n    grid-template-columns: minmax(0,1.4fr) minmax(230px,1fr);\n  }\n  .grid-cols-\\[minmax\\(190px\\,28\\%\\)_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: minmax(190px,28%) minmax(0,1fr);\n  }\n  .grid-cols-\\[minmax\\(448px\\,39\\%\\)_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: minmax(448px,39%) minmax(0,1fr);\n  }\n  .flex-col {\n    flex-direction: column;\n  }\n  .flex-wrap {\n    flex-wrap: wrap;\n  }\n  .place-items-center {\n    place-items: center;\n  }\n  .items-center {\n    align-items: center;\n  }\n  .items-start {\n    align-items: flex-start;\n  }\n  .items-stretch {\n    align-items: stretch;\n  }\n  .justify-center {\n    justify-content: center;\n  }\n  .gap-1 {\n    gap: 0.25rem;\n  }\n  .gap-1\\.5 {\n    gap: calc(0.25rem * 1.5);\n  }\n  .gap-2 {\n    gap: calc(0.25rem * 2);\n  }\n  .gap-2\\.5 {\n    gap: calc(0.25rem * 2.5);\n  }\n  .gap-3 {\n    gap: calc(0.25rem * 3);\n  }\n  .gap-3\\.5 {\n    gap: calc(0.25rem * 3.5);\n  }\n  .gap-4 {\n    gap: calc(0.25rem * 4);\n  }\n  .gap-6 {\n    gap: calc(0.25rem * 6);\n  }\n  .space-y-1 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(0.25rem * var(--tw-space-y-reverse));\n      margin-block-end: calc(0.25rem * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-2 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 2) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 2) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-3 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 3) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 3) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-4 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 4) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 4) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-5 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 5) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 5) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .gap-x-1 {\n    column-gap: 0.25rem;\n  }\n  .gap-x-3 {\n    column-gap: calc(0.25rem * 3);\n  }\n  .gap-y-1 {\n    row-gap: 0.25rem;\n  }\n  .gap-y-3\\.5 {\n    row-gap: calc(0.25rem * 3.5);\n  }\n  .truncate {\n    overflow: hidden;\n    text-overflow: ellipsis;\n    white-space: nowrap;\n  }\n  .overflow-auto {\n    overflow: auto;\n  }\n  .overflow-hidden {\n    overflow: hidden;\n  }\n  .overflow-x-auto {\n    overflow-x: auto;\n  }\n  .overflow-y-auto {\n    overflow-y: auto;\n  }\n  .overscroll-contain {\n    overscroll-behavior: contain;\n  }\n  .rounded {\n    border-radius: 0.25rem;\n  }\n  .rounded-\\[2px\\] {\n    border-radius: 2px;\n  }\n  .rounded-\\[var\\(--studio-radius\\)\\] {\n    border-radius: var(--studio-radius);\n  }\n  .rounded-full {\n    border-radius: calc(infinity * 1px);\n  }\n  .rounded-lg {\n    border-radius: 0.5rem;\n  }\n  .rounded-md {\n    border-radius: 0.375rem;\n  }\n  .rounded-none {\n    border-radius: 0;\n  }\n  .rounded-xl {\n    border-radius: 0.75rem;\n  }\n  .rounded-br-xl {\n    border-bottom-right-radius: 0.75rem;\n  }\n  .border {\n    border-style: var(--tw-border-style);\n    border-width: 1px;\n  }\n  .border-0 {\n    border-style: var(--tw-border-style);\n    border-width: 0px;\n  }\n  .border-t {\n    border-top-style: var(--tw-border-style);\n    border-top-width: 1px;\n  }\n  .border-r {\n    border-right-style: var(--tw-border-style);\n    border-right-width: 1px;\n  }\n  .border-b {\n    border-bottom-style: var(--tw-border-style);\n    border-bottom-width: 1px;\n  }\n  .border-b-2 {\n    border-bottom-style: var(--tw-border-style);\n    border-bottom-width: 2px;\n  }\n  .border-dashed {\n    --tw-border-style: dashed;\n    border-style: dashed;\n  }\n  .border-\\[var\\(--hairline\\)\\] {\n    border-color: var(--hairline);\n  }\n  .border-\\[var\\(--hairline-strong\\)\\] {\n    border-color: var(--hairline-strong);\n  }\n  .border-\\[var\\(--studio-black\\)\\] {\n    border-color: var(--studio-black);\n  }\n  .border-\\[var\\(--studio-divider\\)\\] {\n    border-color: var(--studio-divider);\n  }\n  .border-\\[var\\(--text-muted\\)\\] {\n    border-color: var(--text-muted);\n  }\n  .border-transparent\\! {\n    border-color: transparent !important;\n  }\n  .bg-\\[var\\(--destructive\\)\\]\\/5 {\n    background-color: var(--destructive);\n    @supports (color: color-mix(in lab, red, red)) {\n      background-color: color-mix(in oklab, var(--destructive) 5%, transparent);\n    }\n  }\n  .bg-\\[var\\(--muted\\)\\] {\n    background-color: var(--muted);\n  }\n  .bg-\\[var\\(--studio-action-soft\\)\\] {\n    background-color: var(--studio-action-soft);\n  }\n  .bg-\\[var\\(--studio-black\\)\\] {\n    background-color: var(--studio-black);\n  }\n  .bg-\\[var\\(--studio-control-ink\\)\\] {\n    background-color: var(--studio-control-ink);\n  }\n  .bg-\\[var\\(--studio-divider\\)\\]\\! {\n    background-color: var(--studio-divider) !important;\n  }\n  .bg-\\[var\\(--studio-lime\\)\\] {\n    background-color: var(--studio-lime);\n  }\n  .bg-\\[var\\(--studio-muted\\)\\] {\n    background-color: var(--studio-muted);\n  }\n  .bg-\\[var\\(--studio-selected\\)\\] {\n    background-color: var(--studio-selected);\n  }\n  .bg-\\[var\\(--studio-tag-blue-bg\\,\\#e6f2fc\\)\\] {\n    background-color: var(--studio-tag-blue-bg,#e6f2fc);\n  }\n  .bg-\\[var\\(--studio-tag-violet-bg\\,\\#f0ebfa\\)\\] {\n    background-color: var(--studio-tag-violet-bg,#f0ebfa);\n  }\n  .bg-\\[var\\(--studio-white\\)\\] {\n    background-color: var(--studio-white);\n  }\n  .bg-\\[var\\(--surface-card\\)\\] {\n    background-color: var(--surface-card);\n  }\n  .bg-\\[var\\(--surface-chrome\\)\\] {\n    background-color: var(--surface-chrome);\n  }\n  .bg-\\[var\\(--surface-raised\\)\\] {\n    background-color: var(--surface-raised);\n  }\n  .bg-\\[var\\(--warning\\)\\]\\/10 {\n    background-color: var(--warning);\n    @supports (color: color-mix(in lab, red, red)) {\n      background-color: color-mix(in oklab, var(--warning) 10%, transparent);\n    }\n  }\n  .bg-current {\n    background-color: currentcolor;\n  }\n  .bg-transparent {\n    background-color: transparent;\n  }\n  .bg-white\\/15 {\n    background-color: color-mix(in oklab, #fff 15%, transparent);\n  }\n  .p-2 {\n    padding: calc(0.25rem * 2);\n  }\n  .p-3 {\n    padding: calc(0.25rem * 3);\n  }\n  .p-4 {\n    padding: calc(0.25rem * 4);\n  }\n  .p-5 {\n    padding: calc(0.25rem * 5);\n  }\n  .p-6 {\n    padding: calc(0.25rem * 6);\n  }\n  .px-1 {\n    padding-inline: 0.25rem;\n  }\n  .px-1\\.5 {\n    padding-inline: calc(0.25rem * 1.5);\n  }\n  .px-2 {\n    padding-inline: calc(0.25rem * 2);\n  }\n  .px-3 {\n    padding-inline: calc(0.25rem * 3);\n  }\n  .px-4 {\n    padding-inline: calc(0.25rem * 4);\n  }\n  .px-5 {\n    padding-inline: calc(0.25rem * 5);\n  }\n  .px-6 {\n    padding-inline: calc(0.25rem * 6);\n  }\n  .py-0 {\n    padding-block: 0px;\n  }\n  .py-0\\.5 {\n    padding-block: calc(0.25rem * 0.5);\n  }\n  .py-1 {\n    padding-block: 0.25rem;\n  }\n  .py-1\\.5 {\n    padding-block: calc(0.25rem * 1.5);\n  }\n  .py-2 {\n    padding-block: calc(0.25rem * 2);\n  }\n  .py-3 {\n    padding-block: calc(0.25rem * 3);\n  }\n  .py-3\\.5 {\n    padding-block: calc(0.25rem * 3.5);\n  }\n  .py-4 {\n    padding-block: calc(0.25rem * 4);\n  }\n  .py-5 {\n    padding-block: calc(0.25rem * 5);\n  }\n  .py-px {\n    padding-block: 1px;\n  }\n  .pt-1 {\n    padding-top: 0.25rem;\n  }\n  .pt-5 {\n    padding-top: calc(0.25rem * 5);\n  }\n  .pr-2 {\n    padding-right: calc(0.25rem * 2);\n  }\n  .pr-4 {\n    padding-right: calc(0.25rem * 4);\n  }\n  .pr-9\\! {\n    padding-right: calc(0.25rem * 9) !important;\n  }\n  .pr-10 {\n    padding-right: calc(0.25rem * 10);\n  }\n  .pb-2 {\n    padding-bottom: calc(0.25rem * 2);\n  }\n  .pb-4 {\n    padding-bottom: calc(0.25rem * 4);\n  }\n  .pb-6 {\n    padding-bottom: calc(0.25rem * 6);\n  }\n  .pl-2 {\n    padding-left: calc(0.25rem * 2);\n  }\n  .pl-3 {\n    padding-left: calc(0.25rem * 3);\n  }\n  .pl-4 {\n    padding-left: calc(0.25rem * 4);\n  }\n  .pl-5 {\n    padding-left: calc(0.25rem * 5);\n  }\n  .pl-\\[var\\(--df-depth\\)\\] {\n    padding-left: var(--df-depth);\n  }\n  .text-center {\n    text-align: center;\n  }\n  .text-left {\n    text-align: left;\n  }\n  .text-right {\n    text-align: right;\n  }\n  .font-mono {\n    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New',\n    monospace;\n  }\n  .text-base {\n    font-size: 1rem;\n    line-height: var(--tw-leading, calc(1.5 / 1));\n  }\n  .text-lg {\n    font-size: 1.125rem;\n    line-height: var(--tw-leading, calc(1.75 / 1.125));\n  }\n  .text-sm {\n    font-size: 0.875rem;\n    line-height: var(--tw-leading, calc(1.25 / 0.875));\n  }\n  .text-xl {\n    font-size: 1.25rem;\n    line-height: var(--tw-leading, calc(1.75 / 1.25));\n  }\n  .text-xs {\n    font-size: 0.75rem;\n    line-height: var(--tw-leading, calc(1 / 0.75));\n  }\n  .text-\\[11px\\] {\n    font-size: 11px;\n  }\n  .text-\\[13px\\] {\n    font-size: 13px;\n  }\n  .text-\\[15px\\] {\n    font-size: 15px;\n  }\n  .text-\\[17px\\] {\n    font-size: 17px;\n  }\n  .leading-5 {\n    --tw-leading: calc(0.25rem * 5);\n    line-height: calc(0.25rem * 5);\n  }\n  .leading-9 {\n    --tw-leading: calc(0.25rem * 9);\n    line-height: calc(0.25rem * 9);\n  }\n  .leading-\\[18px\\] {\n    --tw-leading: 18px;\n    line-height: 18px;\n  }\n  .leading-relaxed {\n    --tw-leading: 1.625;\n    line-height: 1.625;\n  }\n  .font-bold {\n    --tw-font-weight: 700;\n    font-weight: 700;\n  }\n  .font-medium {\n    --tw-font-weight: 500;\n    font-weight: 500;\n  }\n  .font-semibold {\n    --tw-font-weight: 600;\n    font-weight: 600;\n  }\n  .break-words {\n    overflow-wrap: break-word;\n  }\n  .break-all {\n    word-break: break-all;\n  }\n  .whitespace-nowrap {\n    white-space: nowrap;\n  }\n  .whitespace-pre-wrap {\n    white-space: pre-wrap;\n  }\n  .text-\\[color\\:var\\(--destructive\\)\\] {\n    color: var(--destructive);\n  }\n  .text-\\[color\\:var\\(--foreground\\)\\] {\n    color: var(--foreground);\n  }\n  .text-\\[color\\:var\\(--studio-action-ink\\)\\] {\n    color: var(--studio-action-ink);\n  }\n  .text-\\[color\\:var\\(--studio-black\\)\\] {\n    color: var(--studio-black);\n  }\n  .text-\\[color\\:var\\(--studio-control-on-ink\\)\\] {\n    color: var(--studio-control-on-ink);\n  }\n  .text-\\[color\\:var\\(--studio-legend\\)\\] {\n    color: var(--studio-legend);\n  }\n  .text-\\[color\\:var\\(--studio-lime\\)\\] {\n    color: var(--studio-lime);\n  }\n  .text-\\[color\\:var\\(--studio-tag-blue-ink\\,\\#235c86\\)\\] {\n    color: var(--studio-tag-blue-ink,#235c86);\n  }\n  .text-\\[color\\:var\\(--studio-tag-violet-ink\\,\\#66409b\\)\\] {\n    color: var(--studio-tag-violet-ink,#66409b);\n  }\n  .text-\\[color\\:var\\(--studio-white\\)\\] {\n    color: var(--studio-white);\n  }\n  .text-\\[color\\:var\\(--studio-white\\)\\]\\! {\n    color: var(--studio-white) !important;\n  }\n  .text-\\[color\\:var\\(--success\\)\\] {\n    color: var(--success);\n  }\n  .text-\\[color\\:var\\(--text-body\\)\\] {\n    color: var(--text-body);\n  }\n  .text-\\[color\\:var\\(--text-faint\\)\\] {\n    color: var(--text-faint);\n  }\n  .text-\\[color\\:var\\(--text-muted\\)\\] {\n    color: var(--text-muted);\n  }\n  .text-\\[color\\:var\\(--text-strong\\)\\] {\n    color: var(--text-strong);\n  }\n  .text-\\[color\\:var\\(--warning\\)\\] {\n    color: var(--warning);\n  }\n  .tabular-nums {\n    --tw-numeric-spacing: tabular-nums;\n    font-variant-numeric: var(--tw-ordinal,) var(--tw-slashed-zero,) var(--tw-numeric-figure,) var(--tw-numeric-spacing,) var(--tw-numeric-fraction,);\n  }\n  .opacity-0 {\n    opacity: 0%;\n  }\n  .shadow-lg {\n    --tw-shadow: 0 10px 15px -3px var(--tw-shadow-color, rgb(0 0 0 / 0.1)), 0 4px 6px -4px var(--tw-shadow-color, rgb(0 0 0 / 0.1));\n    box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n  }\n  .transition-\\[color\\,font-size\\] {\n    transition-property: color,font-size;\n    transition-timing-function: var(--tw-ease, cubic-bezier(0.4, 0, 0.2, 1));\n    transition-duration: var(--tw-duration, 150ms);\n  }\n  .duration-150 {\n    --tw-duration: 150ms;\n    transition-duration: 150ms;\n  }\n  .outline-none {\n    --tw-outline-style: none;\n    outline-style: none;\n  }\n  .select-none {\n    -webkit-user-select: none;\n    user-select: none;\n  }\n  .\\[corner-shape\\:squircle\\] {\n    corner-shape: squircle;\n  }\n  .\\[overflow-anchor\\:none\\] {\n    overflow-anchor: none;\n  }\n  .peer-checked\\:inline-flex {\n    &:is(:where(.peer):checked ~ *) {\n      display: inline-flex;\n    }\n  }\n  .placeholder\\:text-\\[color\\:var\\(--text-muted\\)\\] {\n    &::placeholder {\n      color: var(--text-muted);\n    }\n  }\n  .before\\:invisible {\n    &::before {\n      content: var(--tw-content);\n      visibility: hidden;\n    }\n  }\n  .before\\:absolute {\n    &::before {\n      content: var(--tw-content);\n      position: absolute;\n    }\n  }\n  .before\\:inset-x-0 {\n    &::before {\n      content: var(--tw-content);\n      inset-inline: 0px;\n    }\n  }\n  .before\\:bottom-1\\.5 {\n    &::before {\n      content: var(--tw-content);\n      bottom: calc(0.25rem * 1.5);\n    }\n  }\n  .before\\:-z-10 {\n    &::before {\n      content: var(--tw-content);\n      z-index: calc(10 * -1);\n    }\n  }\n  .before\\:col-start-1 {\n    &::before {\n      content: var(--tw-content);\n      grid-column-start: 1;\n    }\n  }\n  .before\\:row-start-1 {\n    &::before {\n      content: var(--tw-content);\n      grid-row-start: 1;\n    }\n  }\n  .before\\:h-2 {\n    &::before {\n      content: var(--tw-content);\n      height: calc(0.25rem * 2);\n    }\n  }\n  .before\\:bg-\\[var\\(--studio-lime\\)\\] {\n    &::before {\n      content: var(--tw-content);\n      background-color: var(--studio-lime);\n    }\n  }\n  .before\\:text-xl {\n    &::before {\n      content: var(--tw-content);\n      font-size: 1.25rem;\n      line-height: var(--tw-leading, calc(1.75 / 1.25));\n    }\n  }\n  .before\\:font-bold {\n    &::before {\n      content: var(--tw-content);\n      --tw-font-weight: 700;\n      font-weight: 700;\n    }\n  }\n  .before\\:content-\\[attr\\(data-label\\)\\] {\n    &::before {\n      content: var(--tw-content);\n      --tw-content: attr(data-label);\n      content: var(--tw-content);\n    }\n  }\n  .first\\:pl-3 {\n    &:first-child {\n      padding-left: calc(0.25rem * 3);\n    }\n  }\n  .first\\:\\[clip-path\\:polygon\\(0_0\\,100\\%_0\\,calc\\(100\\%_-_11px\\)_100\\%\\,0_100\\%\\)\\] {\n    &:first-child {\n      clip-path: polygon(0 0,100% 0,calc(100% - 11px) 100%,0 100%);\n    }\n  }\n  .last\\:pr-3 {\n    &:last-child {\n      padding-right: calc(0.25rem * 3);\n    }\n  }\n  .last\\:\\[clip-path\\:polygon\\(11px_0\\,100\\%_0\\,100\\%_100\\%\\,0_100\\%\\)\\] {\n    &:last-child {\n      clip-path: polygon(11px 0,100% 0,100% 100%,0 100%);\n    }\n  }\n  .only\\:\\[clip-path\\:none\\] {\n    &:only-child {\n      clip-path: none;\n    }\n  }\n  .checked\\:border-\\[var\\(--studio-control-ink\\)\\] {\n    &:checked {\n      border-color: var(--studio-control-ink);\n    }\n  }\n  .checked\\:bg-\\[var\\(--studio-control-ink\\)\\] {\n    &:checked {\n      background-color: var(--studio-control-ink);\n    }\n  }\n  .focus-within\\:ring-2 {\n    &:focus-within {\n      --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n      box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n    }\n  }\n  .focus-within\\:ring-\\[var\\(--ring\\)\\] {\n    &:focus-within {\n      --tw-ring-color: var(--ring);\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-action-soft\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-action-soft);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-divider\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-divider);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-navigation\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-navigation);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-selected\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-selected);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--surface-hover\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--surface-hover);\n      }\n    }\n  }\n  .hover\\:text-\\[color\\:var\\(--destructive\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        color: var(--destructive);\n      }\n    }\n  }\n  .hover\\:text-\\[color\\:var\\(--studio-black\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        color: var(--studio-black);\n      }\n    }\n  }\n  .hover\\:text-\\[color\\:var\\(--studio-lime\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        color: var(--studio-lime);\n      }\n    }\n  }\n  .focus-visible\\:ring-0 {\n    &:focus-visible {\n      --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(0px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n      box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n    }\n  }\n  .focus-visible\\:ring-2 {\n    &:focus-visible {\n      --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n      box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n    }\n  }\n  .focus-visible\\:ring-\\[var\\(--surface-card\\)\\] {\n    &:focus-visible {\n      --tw-ring-color: var(--surface-card);\n    }\n  }\n  .focus-visible\\:outline-2 {\n    &:focus-visible {\n      outline-style: var(--tw-outline-style);\n      outline-width: 2px;\n    }\n  }\n  .focus-visible\\:-outline-offset-2\\! {\n    &:focus-visible {\n      outline-offset: calc(2px * -1) !important;\n    }\n  }\n  .focus-visible\\:outline-offset-2 {\n    &:focus-visible {\n      outline-offset: 2px;\n    }\n  }\n  .focus-visible\\:outline-\\[var\\(--ring\\)\\] {\n    &:focus-visible {\n      outline-color: var(--ring);\n    }\n  }\n  .focus-visible\\:after\\:absolute {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        position: absolute;\n      }\n    }\n  }\n  .focus-visible\\:after\\:inset-x-4 {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        inset-inline: calc(0.25rem * 4);\n      }\n    }\n  }\n  .focus-visible\\:after\\:bottom-0\\.5 {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        bottom: calc(0.25rem * 0.5);\n      }\n    }\n  }\n  .focus-visible\\:after\\:h-0\\.5 {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        height: calc(0.25rem * 0.5);\n      }\n    }\n  }\n  .focus-visible\\:after\\:bg-current {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        background-color: currentcolor;\n      }\n    }\n  }\n  .enabled\\:hover\\:border-\\[var\\(--text-muted\\)\\] {\n    &:enabled {\n      &:hover {\n        @media (hover: hover) {\n          border-color: var(--text-muted);\n        }\n      }\n    }\n  }\n  .enabled\\:hover\\:bg-\\[var\\(--surface-hover\\)\\] {\n    &:enabled {\n      &:hover {\n        @media (hover: hover) {\n          background-color: var(--surface-hover);\n        }\n      }\n    }\n  }\n  .enabled\\:hover\\:opacity-90 {\n    &:enabled {\n      &:hover {\n        @media (hover: hover) {\n          opacity: 90%;\n        }\n      }\n    }\n  }\n  .enabled\\:hover\\:ring-2 {\n    &:enabled {\n      &:hover {\n        @media (hover: hover) {\n          --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n          box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n        }\n      }\n    }\n  }\n  .enabled\\:hover\\:ring-\\[var\\(--ring\\)\\]\\/30 {\n    &:enabled {\n      &:hover {\n        @media (hover: hover) {\n          --tw-ring-color: var(--ring);\n          @supports (color: color-mix(in lab, red, red)) {\n            --tw-ring-color: color-mix(in oklab, var(--ring) 30%, transparent);\n          }\n        }\n      }\n    }\n  }\n  .enabled\\:active\\:opacity-75 {\n    &:enabled {\n      &:active {\n        opacity: 75%;\n      }\n    }\n  }\n  .disabled\\:cursor-not-allowed {\n    &:disabled {\n      cursor: not-allowed;\n    }\n  }\n  .disabled\\:opacity-50 {\n    &:disabled {\n      opacity: 50%;\n    }\n  }\n  .disabled\\:opacity-60 {\n    &:disabled {\n      opacity: 60%;\n    }\n  }\n  .aria-pressed\\:bg-\\[var\\(--studio-selected\\)\\] {\n    &[aria-pressed=\"true\"] {\n      background-color: var(--studio-selected);\n    }\n  }\n  .data-\\[state\\=active\\]\\:bg-\\[var\\(--studio-control-ink\\)\\] {\n    &[data-state=\"active\"] {\n      background-color: var(--studio-control-ink);\n    }\n  }\n  .data-\\[state\\=active\\]\\:text-\\[color\\:var\\(--studio-control-on-ink\\)\\] {\n    &[data-state=\"active\"] {\n      color: var(--studio-control-on-ink);\n    }\n  }\n  .motion-safe\\:transition-\\[box-shadow\\,color\\,background-color\\] {\n    @media (prefers-reduced-motion: no-preference) {\n      transition-property: box-shadow,color,background-color;\n      transition-timing-function: var(--tw-ease, cubic-bezier(0.4, 0, 0.2, 1));\n      transition-duration: var(--tw-duration, 150ms);\n    }\n  }\n  .motion-safe\\:transition-colors {\n    @media (prefers-reduced-motion: no-preference) {\n      transition-property: color, background-color, border-color, outline-color, text-decoration-color, fill, stroke, --tw-gradient-from, --tw-gradient-via, --tw-gradient-to;\n      transition-timing-function: var(--tw-ease, cubic-bezier(0.4, 0, 0.2, 1));\n      transition-duration: var(--tw-duration, 150ms);\n    }\n  }\n  .motion-safe\\:duration-150 {\n    @media (prefers-reduced-motion: no-preference) {\n      --tw-duration: 150ms;\n      transition-duration: 150ms;\n    }\n  }\n  .max-\\[700px\\]\\:grid-cols-1 {\n    @media (width < 700px) {\n      grid-template-columns: repeat(1, minmax(0, 1fr));\n    }\n  }\n  .forced-colors\\:invisible {\n    @media (forced-colors: active) {\n      visibility: hidden;\n    }\n  }\n  .forced-colors\\:hidden {\n    @media (forced-colors: active) {\n      display: none;\n    }\n  }\n  .forced-colors\\:appearance-auto {\n    @media (forced-colors: active) {\n      appearance: auto;\n    }\n  }\n  .\\[\\&_\\:focus-visible\\]\\:\\[outline\\:2px_solid_var\\(--ring\\)\\] {\n    & :focus-visible {\n      outline: 2px solid var(--ring);\n    }\n  }\n  .\\[\\&_\\:focus-visible\\]\\:outline-offset-2 {\n    & :focus-visible {\n      outline-offset: 2px;\n    }\n  }\n  .\\[\\&\\:not\\(\\:first-child\\)\\]\\:-ml-2 {\n    &:not(:first-child) {\n      margin-left: calc(0.25rem * -2);\n    }\n  }\n  .\\[\\&\\:not\\(\\:first-child\\)\\:not\\(\\:last-child\\)\\]\\:\\[clip-path\\:polygon\\(11px_0\\,100\\%_0\\,calc\\(100\\%_-_11px\\)_100\\%\\,0_100\\%\\)\\] {\n    &:not(:first-child):not(:last-child) {\n      clip-path: polygon(11px 0,100% 0,calc(100% - 11px) 100%,0 100%);\n    }\n  }\n}\n@property --tw-translate-x {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-translate-y {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-translate-z {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-space-y-reverse {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-border-style {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: solid;\n}\n@property --tw-leading {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-font-weight {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-ordinal {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-slashed-zero {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-numeric-figure {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-numeric-spacing {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-numeric-fraction {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-shadow-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-shadow-alpha {\n  syntax: \"<percentage>\";\n  inherits: false;\n  initial-value: 100%;\n}\n@property --tw-inset-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-inset-shadow-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-inset-shadow-alpha {\n  syntax: \"<percentage>\";\n  inherits: false;\n  initial-value: 100%;\n}\n@property --tw-ring-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-ring-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-inset-ring-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-inset-ring-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-ring-inset {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-ring-offset-width {\n  syntax: \"<length>\";\n  inherits: false;\n  initial-value: 0px;\n}\n@property --tw-ring-offset-color {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: #fff;\n}\n@property --tw-ring-offset-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-duration {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-content {\n  syntax: \"*\";\n  initial-value: \"\";\n  inherits: false;\n}\n@property --tw-outline-style {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: solid;\n}\n@layer properties {\n  @supports ((-webkit-hyphens: none) and (not (margin-trim: inline))) or ((-moz-orient: inline) and (not (color:rgb(from red r g b)))) {\n    *, ::before, ::after, ::backdrop {\n      --tw-translate-x: 0;\n      --tw-translate-y: 0;\n      --tw-translate-z: 0;\n      --tw-space-y-reverse: 0;\n      --tw-border-style: solid;\n      --tw-leading: initial;\n      --tw-font-weight: initial;\n      --tw-ordinal: initial;\n      --tw-slashed-zero: initial;\n      --tw-numeric-figure: initial;\n      --tw-numeric-spacing: initial;\n      --tw-numeric-fraction: initial;\n      --tw-shadow: 0 0 #0000;\n      --tw-shadow-color: initial;\n      --tw-shadow-alpha: 100%;\n      --tw-inset-shadow: 0 0 #0000;\n      --tw-inset-shadow-color: initial;\n      --tw-inset-shadow-alpha: 100%;\n      --tw-ring-color: initial;\n      --tw-ring-shadow: 0 0 #0000;\n      --tw-inset-ring-color: initial;\n      --tw-inset-ring-shadow: 0 0 #0000;\n      --tw-ring-inset: initial;\n      --tw-ring-offset-width: 0px;\n      --tw-ring-offset-color: #fff;\n      --tw-ring-offset-shadow: 0 0 #0000;\n      --tw-duration: initial;\n      --tw-content: \"\";\n      --tw-outline-style: solid;\n    }\n  }\n}\n\n@scope ([data-deviceforge-debugger]) {\n/* 可拖动面板的标题翼。只给背景留出曲线宽度，不覆盖相邻操作。 */\r\n.studio-signal-title {\r\n  position: relative;\r\n  display: flex;\r\n  align-items: center;\r\n  gap: 18px;\r\n  min-height: 54px;\r\n  padding-inline: 22px 6px;\r\n  margin-right: 66px;\r\n  background: var(--studio-black);\r\n  color: var(--studio-white);\r\n  white-space: nowrap;\r\n}\r\n.studio-signal-title .studio-shoulder {\r\n  position: absolute;\r\n  left: calc(100% - 1px);\r\n  top: 0;\r\n  height: 100%;\r\n  width: 68px;\r\n  color: var(--studio-black);\r\n  pointer-events: none;\r\n}\r\n.studio-signal-title[data-compact=true] {\r\n  padding-inline: 10px 0;\r\n  gap: 10px;\r\n  margin-right: 38px;\r\n  min-height: 48px;\r\n}\r\n.studio-signal-title[data-compact=true] .studio-shoulder { width: 40px; }\r\n.studio-sequence {\r\n  display: flex;\r\n  align-self: stretch;\r\n  justify-content: center;\r\n  min-width: 50px;\r\n  flex: none;\r\n  font: 600 12px/24px ui-monospace, monospace;\r\n  color: var(--text-muted);\r\n  background: linear-gradient(var(--hairline),var(--hairline)) center / 1px 100% no-repeat;\r\n}\r\n.studio-sequence > span {\r\n  align-self: center;\r\n  border-radius: 9px;\r\n  corner-shape: squircle;\r\n  background: var(--surface-chrome);\r\n  padding-inline: 6px;\r\n}\r\n.studio-sequence[data-selected=true] > span {\r\n  background: var(--studio-control-ink);\r\n  color: var(--studio-control-on-ink);\r\n}\r\n.studio-focus-strip {\r\n  display: flex;\r\n  align-items: center;\r\n  gap: 12px;\r\n  padding: 7px 10px 7px 7px;\r\n  border-radius: 16px;\r\n  corner-shape: squircle;\r\n  background: var(--surface-chrome);\r\n  color: var(--foreground);\r\n}\r\n.studio-focus-mark {\r\n  display: grid;\r\n  place-items: center;\r\n  flex: none;\r\n  width: 38px;\r\n  height: 34px;\r\n  color: var(--studio-control-on-accent);\r\n  background: var(--studio-control-accent);\r\n  border-radius: 11px 18px 18px 11px;\r\n  corner-shape: squircle;\r\n}\r\n.studio-trace-line {\r\n  flex: 1 1 12px;\r\n  min-width: 0;\r\n  height: 8px;\r\n  background: radial-gradient(circle, var(--text-muted) 1px, transparent 1.3px) left center / 6px 6px repeat-x;\r\n  opacity: .4;\r\n}\r\n.studio-focus-strip > button { flex: none; }\r\n.studio-choice-row {\r\n  position: relative;\r\n  min-height: 60px;\r\n  border-radius: 14px;\r\n  corner-shape: squircle;\r\n}\r\n.studio-choice-row + .studio-choice-row { margin-top: 3px; }\r\n.studio-choice-row:not([data-selected=true]) + .studio-choice-row:not([data-selected=true])::before {\r\n  content: '';\r\n  position: absolute;\r\n  inset: -2px 12px auto 44px;\r\n  height: 1px;\r\n  background: var(--hairline);\r\n}\r\n.studio-choice-row:hover { background: var(--surface-hover); }\r\n.studio-choice-row[data-selected=true] { background: var(--studio-selected); }\r\n.studio-choice-row[data-selected=true]::after {\r\n  content: '';\r\n  position: absolute;\r\n  left: 0;\r\n  width: 3px;\r\n  height: 24px;\r\n  border-radius: 99px;\r\n  background: var(--studio-control-ink);\r\n}\r\n.studio-queue {\r\n  display: flex;\r\n  min-height: 0;\r\n  gap: 14px;\r\n  background: var(--surface-chrome);\r\n  border-radius: 22px;\r\n  corner-shape: squircle;\r\n}\r\n.studio-queue[data-compact=false] {\r\n  flex-direction: column;\r\n  width: 30%;\r\n  margin: 18px 20px 18px 0;\r\n  padding: 20px;\r\n}\r\n.studio-queue-count, .studio-queue-pin {\r\n  display: inline-grid;\r\n  place-items: center;\r\n  flex: none;\r\n  font: 600 12px/1 ui-monospace, monospace;\r\n  font-variant-numeric: tabular-nums;\r\n  color: var(--studio-control-on-ink);\r\n  background: var(--studio-control-ink);\r\n}\r\n.studio-queue-count { min-width: 28px; height: 22px; padding-inline: 6px; border-radius: 8px; corner-shape: squircle; }\r\n.studio-queue-body {\r\n  flex: 1;\r\n  min-height: 0;\r\n  overflow-y: auto;\r\n  overscroll-behavior: contain;\r\n  background: radial-gradient(circle, color-mix(in srgb, var(--text-muted) 15%, transparent) .9px, transparent 1px) center top / 14px 14px;\r\n}\r\n.studio-queue-item {\r\n  position: relative;\r\n  display: flex;\r\n  align-items: center;\r\n  padding-block: 5px;\r\n  gap: 12px;\r\n}\r\n.studio-queue-pin {\r\n  position: relative;\r\n  margin-left: 1px;\r\n  width: 30px;\r\n  height: 30px;\r\n  border-radius: 50%;\r\n}\r\n.studio-queue-pin::after, .studio-queue-item::before {\r\n  content: '';\r\n  position: absolute;\r\n  background: var(--text-muted);\r\n  opacity: .45;\r\n}\r\n.studio-queue-pin::after { left: 100%; width: 12px; height: 1px; }\r\n.studio-queue-item::before { left: 15px; inset-block: 0; width: 1px; }\r\n.studio-queue-item:first-child::before { top: 50%; }\r\n.studio-queue-item:last-child::before { bottom: 50%; }\r\n.studio-queue[data-compact=true] {\r\n  margin: 8px 10px;\r\n  max-height: 45%;\r\n  flex-wrap: wrap;\r\n  align-items: center;\r\n  gap: 6px;\r\n  padding: 8px;\r\n  overflow-y: auto;\r\n}\r\n.studio-queue[data-compact=true] > div:first-child { margin-right: auto; }\r\n.studio-queue[data-compact=true] .studio-queue-body { order: 1; flex: 1 0 100%; max-height: 116px; }\r\n@container (max-width: 380px) {\r\n  .studio-queue[data-compact=true] > div:first-child button { gap: 4px; padding-inline: 3px; }\r\n  .studio-queue[data-compact=true] > div:first-child button > svg { display: none; }\r\n  .studio-queue[data-compact=true] > button { padding-inline: 10px; }\r\n  .studio-choice-row { gap: 4px; padding-inline: 8px; }\r\n  .studio-choice-row > label { gap: 7px; min-width: 94px; }\r\n  .studio-choice-row > button { gap: 4px; padding-inline: 4px; }\r\n}\r\n@media (prefers-reduced-motion: no-preference) {\r\n  .studio-focus-mark { transition: transform var(--studio-control-duration) ease-out; }\r\n  .studio-focus-strip:has(button:enabled:is(:hover, :focus-visible)) .studio-focus-mark { transform: translateX(3px); }\r\n  .studio-queue-item { animation: studio-queue-arrive var(--studio-control-duration) ease-out; }\r\n  @keyframes studio-queue-arrive { from { opacity: .5; transform: translateY(-4px); } }\r\n}\r\n\r\n/* 轮廓只绘制在底层，不裁掉文字、焦点或点击区域。 */\r\nbutton.studio-action-button, button.studio-icon-button {\r\n  --action-face: var(--secondary);\r\n  --action-text: var(--foreground);\r\n  position: relative;\r\n  isolation: isolate;\r\n  color: var(--action-text);\r\n  background: transparent;\r\n  border-radius: 999px;\r\n  corner-shape: round;\r\n  font-weight: 600;\r\n  cursor: pointer;\r\n}\r\nbutton.studio-action-button::before, button.studio-icon-button::before {\r\n  content: '';\r\n  position: absolute;\r\n  z-index: -1;\r\n  inset: 0;\r\n  border-radius: inherit;\r\n  corner-shape: inherit;\r\n  background: var(--action-face);\r\n  pointer-events: none;\r\n}\r\nbutton.studio-action-button {\r\n  min-height: 42px;\r\n  max-width: 100%;\r\n  height: auto;\r\n  gap: 8px;\r\n  padding: 8px 19px;\r\n  white-space: normal;\r\n  overflow-wrap: anywhere;\r\n}\r\nbutton.studio-action-button[aria-busy=true] { opacity: 1; }\r\nbutton.studio-action-button[data-density=\"compact\"][data-tone=\"secondary\"] {\r\n  --action-face: var(--surface-chrome);\r\n  --action-text: var(--foreground);\r\n}\r\nbutton.studio-action-button[data-density=\"compact\"][data-shape=\"pill\"] {\r\n  min-height: 36px;\r\n  padding: 6px 13px;\r\n}\r\n.studio-action-button[data-shape=\"link\"] > span:last-child {\r\n  min-width: 0;\r\n  flex: 1;\r\n  text-align: center;\r\n}\r\n.studio-action-symbol { display: grid; flex: none; place-items: center; }\r\n.studio-action-button[data-tone=\"primary\"], button.studio-icon-button[aria-pressed=\"true\"] {\r\n  --action-face: var(--studio-control-ink);\r\n  --action-text: var(--studio-control-on-ink);\r\n}\r\n.studio-action-button[data-tone=\"danger\"] {\r\n  --action-text: var(--studio-control-danger);\r\n  --action-face: color-mix(in srgb, var(--studio-control-danger) 9%, var(--card));\r\n}\r\nbutton.studio-action-button[data-tone=\"quiet\"] { --action-face: transparent; padding-inline: 12px; }\r\nbutton.studio-action-button[data-shape=\"leaf\"] {\r\n  border-radius: 30px 10px;\r\n  corner-shape: superellipse(1.2);\r\n  padding-inline: 23px;\r\n}\r\n/* 连接键：正文可伸缩，右端两道曲线汇入独立的圆形操作区。 */\r\nbutton.studio-action-button[data-shape=\"link\"] {\r\n  flex-direction: row-reverse;\r\n  min-width: 94px;\r\n  gap: 18px;\r\n  padding: 5px 5px 5px 20px;\r\n}\r\n.studio-action-button[data-shape=\"link\"]::before {\r\n  mask: linear-gradient(currentColor 0 0) left / calc(100% - 63px) 100% no-repeat,\r\n    url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 42' preserveAspectRatio='none'%3E%3Cpath d='M0 0H2C9 0 10 0 14 3.5S19 7 22 7S26 7 30 3.5S35 0 42 0H64V42H42C35 42 34 42 30 38.5S25 35 22 35S18 35 14 38.5S9 42 2 42H0Z'/%3E%3C/svg%3E\") right / 64px 100% no-repeat;\r\n}\r\n.studio-action-button[data-shape=\"link\"] .studio-action-symbol {\r\n  width: 32px;\r\n  height: 32px;\r\n  border-radius: 50%;\r\n  background: var(--studio-control-accent);\r\n  color: var(--studio-control-on-accent);\r\n}\r\n.studio-action-button[data-shape=\"link\"][data-tone=\"danger\"] .studio-action-symbol {\r\n  background: var(--card);\r\n  color: var(--action-text);\r\n}\r\nbutton.studio-action-button[data-shape=\"stub\"] {\r\n  border-radius: 17px;\r\n  corner-shape: superellipse(1.3);\r\n  padding-left: 14px;\r\n  gap: 13px;\r\n}\r\n.studio-action-button[data-shape=\"stub\"]::before {\r\n  mask: linear-gradient(black 0 0) subtract,\r\n    url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 5' preserveAspectRatio='none'%3E%3Cpath d='M0 0C3 0 4 0 6 2.5S8 5 10 5S12 5 14 2.5S17 0 20 0Z'/%3E%3C/svg%3E\") left 33px top 0 / 20px 5px no-repeat,\r\n    url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 5' preserveAspectRatio='none'%3E%3Cpath d='M0 5C3 5 4 5 6 2.5S8 0 10 0S12 0 14 2.5S17 5 20 5Z'/%3E%3C/svg%3E\") left 33px bottom 0 / 20px 5px no-repeat;\r\n}\r\n.studio-action-button[data-shape=\"stub\"] .studio-action-symbol {\r\n  width: 30px;\r\n  min-height: 22px;\r\n  padding-right: 13px;\r\n  border-right: 1px dashed color-mix(in srgb, currentColor 32%, transparent);\r\n}\r\nbutton.studio-icon-button { width: 40px; height: 40px; }\r\nbutton.studio-icon-button[data-shape=\"pin\"] {\r\n  border-radius: 50% 50% 50% 16%;\r\n  corner-bottom-left-shape: squircle;\r\n}\r\nbutton.studio-icon-button[data-shape=\"bloom\"]::before {\r\n  border-radius: 0;\r\n  /* 闭合的周期样条，花瓣之间不出现尖点。 */\r\n  mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 40' preserveAspectRatio='none'%3E%3Cpath d='M20 0.07C22.04 0.07 24.08 2.65 26.73 3.74S32.65 4.47 34.09 5.91S35.16 10.61 36.26 13.27S39.93 17.96 39.93 20S37.35 24.08 36.26 26.73S35.53 32.65 34.09 34.09S29.39 35.16 26.73 36.26S22.04 39.93 20 39.93S15.92 37.35 13.27 36.26S7.35 35.53 5.91 34.09S4.84 29.39 3.74 26.73S0.07 22.04 0.07 20S2.65 15.92 3.74 13.27S4.47 7.35 5.91 5.91S10.61 4.84 13.27 3.74S17.96 0.07 20 0.07Z'/%3E%3C/svg%3E\") center / contain no-repeat;\r\n}\r\nbutton.studio-icon-button[aria-pressed=\"true\"]::after {\r\n  position: absolute;\r\n  content: '';\r\n  width: 5px;\r\n  height: 5px;\r\n  bottom: 5px;\r\n  background: var(--studio-control-accent);\r\n  border-radius: 50%;\r\n}\r\nbutton.studio-icon-button[aria-pressed=\"true\"] { padding-bottom: 3px; }\r\n.studio-field { display: grid; gap: 9px; min-width: 0; color: var(--foreground); }\r\n.studio-field > label { gap: 4px; padding-inline: 4px; font-size: 13px; font-weight: 600; }\r\n.studio-field > small { padding-inline: 4px; font-size: 12px; color: var(--muted-foreground); }\r\n.studio-field > label > span[aria-hidden], .studio-field > small[role=\"alert\"] { color: var(--studio-control-danger); }\r\n.studio-entry, .studio-field [data-slot=\"select-trigger\"], .studio-search-field > label {\r\n  display: flex;\r\n  align-items: center;\r\n  gap: 10px;\r\n  background: var(--secondary);\r\n  color: var(--foreground);\r\n  border: 1px solid transparent;\r\n  border-radius: var(--studio-control-radius);\r\n  corner-shape: superellipse(1.35);\r\n  min-height: 46px;\r\n  padding: 5px 14px;\r\n  min-width: 0;\r\n  box-shadow: none;\r\n}\r\n.studio-entry-icon, .studio-entry-unit {\r\n  flex: none;\r\n  display: grid;\r\n  place-items: center;\r\n  color: var(--muted-foreground);\r\n}\r\n.studio-entry-icon svg { width: 17px; height: 17px; }\r\n.studio-entry-unit { font: 550 12px var(--font-mono); padding: 4px 9px; background: var(--card); border-radius: 999px; }\r\n.studio-entry :is(input, textarea), .studio-search-field input {\r\n  flex: 1;\r\n  min-width: 0;\r\n  border: 0;\r\n  padding: 0;\r\n  border-radius: 0;\r\n  background: transparent;\r\n  color: var(--foreground);\r\n  font-size: 14px;\r\n  box-shadow: none;\r\n  outline: none;\r\n}\r\n.studio-entry input { height: 32px; }\r\n.studio-entry :is(input, textarea)::placeholder, .studio-search-field input::placeholder { color: var(--muted-foreground); }\r\n.studio-entry:has(.studio-icon-button), .studio-field [data-slot=\"select-trigger\"] { padding-right: 6px; }\r\n.studio-entry .studio-icon-button, .studio-field [data-slot=\"select-trigger\"] > svg {\r\n  width: 32px;\r\n  height: 32px;\r\n  border-radius: 50%;\r\n  background: var(--card);\r\n  color: var(--foreground);\r\n  opacity: 1;\r\n}\r\n.studio-entry .studio-icon-button { --action-face: transparent; background: transparent; }\r\n.studio-field [data-slot=\"select-trigger\"] > svg { padding: 8px; }\r\n.studio-field [data-slot=\"select-trigger\"][aria-expanded=true] > svg { transform: rotate(180deg); }\r\n.studio-field-menu.studio-soft-surface { border-radius: var(--studio-control-radius); background: var(--popover); color: var(--foreground); }\r\n.studio-field-menu [role=option] { border-radius: 999px; min-height: 36px; }\r\n.studio-field-menu [role=option]:is([data-state=checked], [data-highlighted]) { background: var(--accent); color: var(--foreground); }\r\n.studio-search-field > label { border-radius: 999px; corner-shape: round; padding-left: 18px; }\r\n.studio-search-field > button { border-radius: 50%; right: 8px; color: var(--foreground); background: var(--card); }\r\n.studio-search-field > label > svg { color: var(--foreground); }\r\n.studio-memo { display: grid; padding: 14px 16px 10px; gap: 6px; }\r\n.studio-memo textarea { resize: vertical; min-height: 60px; }\r\n.studio-memo small { justify-self: end; font: 500 11px var(--font-mono); color: var(--muted-foreground); }\r\n.studio-entry:focus-within, .studio-field [data-slot=\"select-trigger\"]:is(:focus-visible, [aria-expanded=true]),\r\n.studio-search-field > label:focus-within {\r\n  border-color: var(--studio-control-ink);\r\n  background: var(--card);\r\n  box-shadow: 0 0 0 3px color-mix(in srgb, var(--studio-control-ink) 10%, transparent);\r\n}\r\n.studio-entry:focus-within .studio-entry-icon { color: var(--studio-control-ink); }\r\n.studio-entry:has([aria-invalid=true]), .studio-field [data-slot=\"select-trigger\"][aria-invalid=true] {\r\n  border-color: var(--studio-control-danger);\r\n  background: color-mix(in srgb, var(--studio-control-danger) 5%, var(--card));\r\n}\r\n.studio-entry:has(:disabled), .studio-search-field > label:has(:disabled) { opacity: .6; }\r\n\r\n/* 页签和输入框共用一块底色；窄屏长标题保留折行空间。 */\r\n.studio-field[data-shape=\"tab\"] {\r\n  --tab-face: var(--secondary);\r\n  row-gap: 0;\r\n}\r\n.studio-field[data-shape=\"tab\"] > label {\r\n  position: relative;\r\n  width: fit-content;\r\n  max-width: calc(100% - 42px);\r\n  padding: 12px 6px 4px 16px;\r\n  border-top-left-radius: 18px;\r\n  corner-shape: superellipse(1.3);\r\n  background: var(--tab-face);\r\n  line-height: 1.3;\r\n  overflow-wrap: anywhere;\r\n}\r\n.studio-field[data-shape=\"tab\"] > label::after {\r\n  content: '';\r\n  position: absolute;\r\n  left: calc(100% - 1px);\r\n  bottom: 0;\r\n  width: 42px;\r\n  height: 100%;\r\n  background: var(--tab-face);\r\n  pointer-events: none;\r\n  mask: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 42 34' preserveAspectRatio='none'%3E%3Cpath d='M0 0H1C14 0 14 0 21 17S28 34 41 34H0Z'/%3E%3C/svg%3E\") center / 100% 100% no-repeat;\r\n}\r\n.studio-field[data-shape=\"tab\"] .studio-entry {\r\n  background: var(--tab-face);\r\n  border-top-left-radius: 0;\r\n  border-color: transparent;\r\n  box-shadow: none;\r\n  position: relative;\r\n}\r\n.studio-field[data-shape=\"tab\"] > small { margin-top: 8px; }\r\n.studio-field[data-shape=\"tab\"]:focus-within { --tab-face: var(--accent); }\r\n.studio-field[data-shape=\"tab\"]:focus-within .studio-entry::after,\r\n.studio-field[data-shape=\"tab\"]:has([aria-invalid=\"true\"]) .studio-entry::after {\r\n  content: '';\r\n  position: absolute;\r\n  inset: auto 18px 0;\r\n  height: 2px;\r\n  border-radius: 999px;\r\n  background: var(--studio-control-ink);\r\n}\r\n.studio-field[data-shape=\"tab\"]:has([aria-invalid=\"true\"]) .studio-entry::after { background: var(--studio-control-danger); }\r\n\r\n/* 字数计数器嵌在右下角留出的缺口，始终位于文字和缩放手柄下方。 */\r\n.studio-memo[data-shape=\"pocket\"] {\r\n  position: relative;\r\n  isolation: isolate;\r\n  background: transparent;\r\n  border: 0;\r\n  box-shadow: none;\r\n  padding: 16px 16px 0;\r\n  gap: 10px;\r\n}\r\n.studio-memo[data-shape=\"pocket\"]::before {\r\n  content: '';\r\n  position: absolute;\r\n  z-index: -1;\r\n  inset: 0;\r\n  border-radius: inherit;\r\n  corner-shape: inherit;\r\n  background: var(--secondary);\r\n  mask: linear-gradient(currentColor 0 0) top / 100% calc(100% - 39px) no-repeat,\r\n    linear-gradient(currentColor 0 0) left / calc(100% - 109px) 100% no-repeat,\r\n    url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 110 40' preserveAspectRatio='none'%3E%3Cpath d='M0 0H110V1C110 10 110 10 96 10H42C29 10 29 10 22 25S15 40 2 40H0Z'/%3E%3C/svg%3E\") right bottom / 110px 40px no-repeat;\r\n}\r\n.studio-memo[data-shape=\"pocket\"] small {\r\n  margin-right: -14px;\r\n  line-height: 24px;\r\n  min-width: 74px;\r\n  text-align: center;\r\n  border-radius: 999px;\r\n  background: var(--accent);\r\n  color: var(--foreground);\r\n}\r\n.studio-memo[data-shape=\"pocket\"]:focus-within small { background: var(--studio-control-ink); color: var(--studio-control-on-ink); }\r\n.studio-memo[data-shape=\"pocket\"]:focus-within textarea { box-shadow: inset 2px 0 var(--studio-control-ink); }\r\n.studio-memo[data-shape=\"pocket\"] textarea { padding-inline: 6px; }\r\n.studio-memo[data-shape=\"pocket\"]:has([aria-invalid=true]) textarea { box-shadow: inset 2px 0 var(--studio-control-danger); }\r\n@media (hover: hover) {\r\n  button.studio-action-button:enabled:hover::before, button.studio-icon-button:enabled:hover::before {\r\n    background: color-mix(in srgb, var(--action-text) 8%, var(--action-face));\r\n  }\r\n}\r\n@media (prefers-reduced-motion: no-preference) {\r\n  .studio-action-symbol, .studio-action-button::before, .studio-icon-button::before, .studio-entry-icon,\r\n  .studio-field:not([data-shape=\"tab\"]) .studio-entry, .studio-memo small,\r\n  .studio-field [data-slot=\"select-trigger\"] > svg, button.studio-icon-button > svg {\r\n    transition: transform var(--studio-control-duration), color var(--studio-control-duration),\r\n      background-color var(--studio-control-duration), border-color var(--studio-control-duration), box-shadow var(--studio-control-duration);\r\n  }\r\n  .studio-action-button[data-shape=\"link\"]:enabled:hover .studio-action-symbol { transform: scale(1.1); }\r\n  .studio-icon-button[data-shape=\"bloom\"]:enabled:hover::before { transform: rotate(24deg); }\r\n  .studio-icon-button:enabled:hover > svg { transform: scale(1.1); }\r\n}\r\n\n}";
//#endregion
//#region examples/browser-debugger/src/ui.tsx
function K({ primary: e, soft: t, ...n }) {
	return /* @__PURE__ */ i(Ce, {
		tone: e ? "primary" : t ? "quiet" : "secondary",
		...n
	});
}
function nt({ kind: e }) {
	return /* @__PURE__ */ i(Fe, {
		tone: e === "server" ? "violet" : "blue",
		icon: /* @__PURE__ */ i(U, {
			name: e,
			size: 12
		}),
		children: e === "browser" ? "前端" : "后端"
	});
}
function rt({ value: e, onChange: t, sources: n, roomy: r = !1 }) {
	let a = (e) => n?.filter((t) => t === e).length;
	return /* @__PURE__ */ i(Ve, {
		roomy: r,
		label: "插件来源",
		value: e,
		onChange: t,
		options: [
			{
				value: "",
				label: "全部",
				count: n?.length
			},
			{
				value: "browser",
				label: "前端",
				count: a("browser")
			},
			{
				value: "server",
				label: "后端",
				count: a("server")
			}
		]
	});
}
function q({ children: e, warning: t = !1 }) {
	return /* @__PURE__ */ i("span", {
		className: `${t ? "bg-[var(--warning)]/10 text-[color:var(--warning)]" : "bg-[var(--studio-action-soft)] text-[color:var(--text-body)]"} inline-flex rounded px-1.5 py-0.5 text-xs`,
		children: e
	});
}
function J({ checked: e, onChange: t, children: n, disabled: r = !1 }) {
	return /* @__PURE__ */ a("label", {
		className: "flex cursor-pointer items-start gap-2 text-[13px] text-[color:var(--text-muted)]",
		children: [/* @__PURE__ */ i(Se, {
			checked: e,
			disabled: r,
			onChange: (e) => t(e.currentTarget.checked)
		}), n]
	});
}
function Y({ value: e, label: t = "查看辅助 JSON" }) {
	return /* @__PURE__ */ a("details", {
		className: "min-w-0 rounded-lg border border-[var(--hairline)] bg-[var(--muted)] text-[13px]",
		children: [/* @__PURE__ */ i("summary", {
			className: "cursor-pointer px-3 py-2 text-[color:var(--text-muted)]",
			children: t
		}), /* @__PURE__ */ i("pre", {
			className: "max-h-64 overflow-auto whitespace-pre-wrap break-all border-t border-[var(--hairline)] p-3 text-xs text-[color:var(--foreground)]",
			children: JSON.stringify(e, null, 2)
		})]
	});
}
function X({ title: e, children: t }) {
	return /* @__PURE__ */ a("div", {
		className: "flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--hairline)] p-6 text-center",
		children: [/* @__PURE__ */ i("p", {
			className: "text-sm font-medium text-[color:var(--foreground)]",
			children: e
		}), /* @__PURE__ */ i("div", {
			className: "max-w-xl text-[13px] leading-relaxed text-[color:var(--text-muted)]",
			children: t
		})]
	});
}
function Z({ label: e, children: t }) {
	return /* @__PURE__ */ a("div", {
		className: "grid min-w-0 grid-cols-[100px_minmax(0,1fr)] gap-2 border-b border-[var(--hairline)] py-2 text-[13px]",
		children: [/* @__PURE__ */ i("dt", {
			className: "text-[color:var(--text-muted)]",
			children: e
		}), /* @__PURE__ */ i("dd", {
			className: "min-w-0 break-all text-[color:var(--foreground)]",
			children: t
		})]
	});
}
async function it(e, t) {
	if (t.defaultView?.navigator.clipboard?.writeText) {
		await t.defaultView.navigator.clipboard.writeText(e);
		return;
	}
	let n = t.activeElement, r = t.createElement("textarea");
	r.value = e, r.className = "fixed left-0 top-0 size-px opacity-0", r.setAttribute("aria-label", "复制日志 ID"), t.body.append(r), r.select();
	try {
		if (!t.execCommand("copy")) throw Error("复制不可用，请选择并手动复制日志 ID");
	} finally {
		r.remove(), n instanceof HTMLElement && n.focus();
	}
}
function Q({ value: t, label: n = "复制日志 ID" }) {
	let [r, o] = e.useState(""), s = e.useRef(null);
	return t ? /* @__PURE__ */ a("span", {
		ref: s,
		className: "inline-flex min-w-0 flex-wrap items-center gap-2",
		children: [
			/* @__PURE__ */ i("code", {
				className: "break-all text-xs",
				title: t,
				children: t
			}),
			/* @__PURE__ */ i(K, {
				onClick: () => {
					let e = s.current?.ownerDocument;
					e && it(t, e).then(() => o("已复制"), (e) => o(e instanceof Error ? e.message : "复制失败"));
				},
				children: n
			}),
			/* @__PURE__ */ i("span", {
				role: "status",
				className: "text-xs text-[color:var(--text-muted)]",
				children: r
			})
		]
	}) : /* @__PURE__ */ i("span", {
		className: "text-xs text-[color:var(--text-muted)]",
		children: "未提供日志 ID"
	});
}
function at({ value: e }) {
	if (e === null) return null;
	let t = s(e), n = s(t.result_metadata), o = s(t.artifact), u = l(t.status) || l(t.state), d = s(t.host), f = s(t.owner);
	return /* @__PURE__ */ a("section", {
		"aria-label": "最近操作结果",
		className: "space-y-3 rounded-lg border border-[var(--hairline)] bg-[var(--muted)] p-3",
		children: [
			/* @__PURE__ */ a("div", {
				className: "flex flex-wrap items-center gap-2",
				children: [/* @__PURE__ */ i("h3", {
					className: "text-sm font-medium",
					children: "最近操作结果"
				}), u && /* @__PURE__ */ i(q, {
					warning: /failed|rejected|indeterminate|unconfirmed/.test(u),
					children: u
				})]
			}),
			l(t.reason) && /* @__PURE__ */ i("p", {
				className: "text-[13px] text-[color:var(--text-muted)]",
				children: l(t.reason)
			}),
			t.source === "host-dom" && /* @__PURE__ */ a(r, { children: [
				/* @__PURE__ */ i("h4", {
					className: "text-sm font-medium",
					children: "宿主节点 · 只读身份"
				}),
				/* @__PURE__ */ a("dl", { children: [
					/* @__PURE__ */ i(Z, {
						label: "名称",
						children: l(d.label, "未提供")
					}),
					/* @__PURE__ */ a(Z, {
						label: "标签 / 角色",
						children: [
							l(d.tag),
							" · ",
							l(d.role, "未提供")
						]
					}),
					/* @__PURE__ */ i(Z, {
						label: "插入能力",
						children: "此普通节点不可插入"
					}),
					/* @__PURE__ */ i(Z, {
						label: "最近公开槽位",
						children: typeof d.nearest_slot == "string" ? d.nearest_slot : l(s(d.nearest_slot).id, "未观测到真实公开祖先槽位")
					}),
					/* @__PURE__ */ i(Z, {
						label: "所在路由",
						children: typeof d.route == "string" ? d.route : l(s(d.route).path, "未提供")
					})
				] }),
				/* @__PURE__ */ i("p", {
					className: "text-[13px] text-[color:var(--text-muted)]",
					children: "该身份没有插件节点引用，不能点击、填值或作为插件动作目标。"
				})
			] }),
			l(f.pluginId) && /* @__PURE__ */ a("p", {
				className: "break-all text-[13px]",
				children: [
					"拾取归属：",
					/* @__PURE__ */ i("code", { children: l(f.pluginId) }),
					" · 代次 ",
					/* @__PURE__ */ i("code", { children: String(f.generation ?? "未提供") })
				]
			}),
			typeof t.matched == "number" && /* @__PURE__ */ a("p", {
				className: "text-sm",
				children: [
					"命中 ",
					t.matched,
					" 个节点"
				]
			}),
			[
				"added",
				"removed",
				"changed"
			].some((e) => Array.isArray(t[e])) && /* @__PURE__ */ a("div", {
				className: "flex gap-4 text-sm",
				children: [
					/* @__PURE__ */ a("span", { children: ["新增 ", c(t.added).length] }),
					/* @__PURE__ */ a("span", { children: ["移除 ", c(t.removed).length] }),
					/* @__PURE__ */ a("span", { children: ["变更 ", c(t.changed).length] })
				]
			}),
			l(t.job_id) && /* @__PURE__ */ a("dl", { children: [/* @__PURE__ */ i(Z, {
				label: "原任务 ID",
				children: /* @__PURE__ */ i("code", { children: l(t.job_id) })
			}), /* @__PURE__ */ i(Z, {
				label: "任务状态",
				children: l(t.status, "请沿原任务入口查询")
			})] }),
			n.included === !1 && /* @__PURE__ */ a("p", {
				className: "text-[13px] text-[color:var(--text-muted)]",
				children: [
					"结果正文未收集：",
					l(n.type),
					"，",
					String(n.bytes ?? "未知"),
					" 字节。"
				]
			}),
			t.businessOutcome === "unknown" && /* @__PURE__ */ i("p", {
				className: "text-[13px] text-[color:var(--warning)]",
				children: "业务结果未知；合成事件派发不代表设备或业务操作成功。"
			}),
			l(o.id) && /* @__PURE__ */ a("p", {
				className: "text-[13px]",
				children: ["报告产物：", /* @__PURE__ */ i("code", { children: l(o.id) })]
			}),
			/* @__PURE__ */ i(Y, { value: e })
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/timeline-view.tsx
function ot({ state: t, controller: n, initialQuery: o = "" }) {
	let [u, d] = e.useState(""), [f, p] = e.useState(""), [m, h] = e.useState(!0), [_, v] = e.useState(""), [y, b] = e.useState(!1), [x, S] = e.useState(null), [C, w] = e.useState(o), [T, E] = e.useState(!0), D = e.useRef(null);
	e.useEffect(() => {
		if (!y || !t.open || !t.sessionId || t.stale) return;
		let e = setInterval(() => {
			n.events();
		}, 3e3);
		return () => clearInterval(e);
	}, [
		n,
		y,
		t.open,
		t.sessionId,
		t.stale
	]), e.useEffect(() => {
		y && D.current?.scrollIntoView({ block: "nearest" });
	}, [t.events.length, y]);
	let O = t.events.filter((e) => (!u || e.target?.kind === u) && (!f || e.level === f) && (m || !t.target || e.target && t.observers.some((t) => g(t.target) === g(e.target))) && (!_ || `${e.label} ${e.logId ?? ""} ${e.target?.name ?? ""} ${e.target?.pluginId ?? ""}`.toLocaleLowerCase().includes(_.toLocaleLowerCase()))), k = s(t.logs);
	return /* @__PURE__ */ a("div", {
		className: "space-y-4",
		children: [
			/* @__PURE__ */ i("h2", {
				className: "text-[15px] font-semibold",
				children: "事件时间线与公共日志"
			}),
			/* @__PURE__ */ a("div", {
				className: "flex flex-wrap items-center gap-3",
				children: [
					/* @__PURE__ */ i(rt, {
						value: u,
						onChange: d
					}),
					/* @__PURE__ */ a(G, {
						"aria-label": "事件级别",
						value: f,
						onChange: (e) => p(e.currentTarget.value),
						children: [
							/* @__PURE__ */ i("option", {
								value: "",
								children: "全部级别"
							}),
							/* @__PURE__ */ i("option", {
								value: "info",
								children: "信息"
							}),
							/* @__PURE__ */ i("option", {
								value: "error",
								children: "错误 / 未确认"
							})
						]
					}),
					/* @__PURE__ */ a(J, {
						checked: m,
						onChange: h,
						children: ["包含历史会话 ", m ? "开" : "关"]
					}),
					/* @__PURE__ */ i(He, {
						"aria-label": "搜索事件",
						className: "min-w-32 flex-1",
						placeholder: "搜索事件、插件、日志 ID",
						value: _,
						onChange: (e) => v(e.currentTarget.value)
					}),
					/* @__PURE__ */ i("span", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: y ? "自动跟随中" : "已暂停跟随"
					}),
					/* @__PURE__ */ i(K, {
						onClick: () => b(!y),
						children: y ? "暂停跟随" : "继续跟随"
					}),
					/* @__PURE__ */ i(K, {
						disabled: !t.sessionId || !!t.busy,
						onClick: () => void n.events(),
						children: "读取下一页"
					})
				]
			}),
			(t.eventGap || t.droppedEvents > 0) && /* @__PURE__ */ a("p", {
				role: "status",
				className: "text-[13px] text-[color:var(--warning)]",
				children: [
					"事件游标存在缺口或截断：宿主已丢弃 ",
					t.droppedEvents,
					" 条。前端仅保留最近 500 条缓存，缺失不等于未发生。"
				]
			}),
			/* @__PURE__ */ a("div", {
				className: "grid grid-cols-[minmax(0,1.4fr)_minmax(230px,1fr)] gap-4 max-[700px]:grid-cols-1",
				children: [/* @__PURE__ */ a("section", {
					className: "max-h-80 min-w-0 overflow-auto rounded-lg border border-[var(--hairline)]",
					"aria-label": "事件列表",
					children: [O.length ? /* @__PURE__ */ a("table", {
						className: "w-full text-left text-[13px]",
						children: [/* @__PURE__ */ i("thead", {
							className: "sticky top-0 bg-[var(--muted)] text-[color:var(--text-muted)]",
							children: /* @__PURE__ */ a("tr", { children: [
								/* @__PURE__ */ i("th", {
									className: "p-2",
									children: "序号"
								}),
								/* @__PURE__ */ i("th", {
									className: "p-2",
									children: "事件"
								}),
								/* @__PURE__ */ i("th", {
									className: "p-2",
									children: "代次"
								})
							] })
						}), /* @__PURE__ */ i("tbody", { children: O.map((e) => /* @__PURE__ */ a("tr", {
							className: `${x?.key === e.key ? "bg-[var(--studio-selected)]" : "hover:bg-[var(--surface-hover)]"} border-t border-[var(--hairline)]`,
							children: [
								/* @__PURE__ */ i("td", {
									className: "p-2 font-mono text-xs",
									children: e.sequence
								}),
								/* @__PURE__ */ a("td", {
									className: "p-2",
									children: [e.target && /* @__PURE__ */ a("span", {
										className: "flex items-center gap-2 break-all text-xs",
										children: [/* @__PURE__ */ i(nt, { kind: e.target.kind }), M(e.target)]
									}), /* @__PURE__ */ i(W, {
										variant: "row",
										className: `${e.level === "error" ? "text-[color:var(--destructive)]" : ""} w-full break-all text-left`,
										onClick: () => S(e),
										children: e.label
									})]
								}),
								/* @__PURE__ */ i("td", {
									className: "p-2 font-mono text-xs",
									children: e.target?.generation ?? "未知"
								})
							]
						}, e.key)) })]
					}) : /* @__PURE__ */ i(X, {
						title: "暂无匹配的已缓存事件",
						children: "可手动读取下一页，或继续跟随。暂停仅影响自动读取，不暂停业务。"
					}), /* @__PURE__ */ i("div", { ref: D })]
				}), /* @__PURE__ */ i("section", {
					className: "min-w-0 space-y-3 rounded-lg border border-[var(--hairline)] p-3",
					"aria-label": "事件详情",
					children: x ? /* @__PURE__ */ a(r, { children: [
						/* @__PURE__ */ i("h3", {
							className: "break-all text-sm font-medium",
							children: x.label
						}),
						/* @__PURE__ */ i(q, {
							warning: x.level === "error",
							children: x.level
						}),
						/* @__PURE__ */ a("p", {
							className: "break-all text-xs text-[color:var(--text-muted)]",
							children: [
								x.target ? M(x.target) : "目标未知",
								" · ",
								x.target?.generation ?? "代次未知"
							]
						}),
						/* @__PURE__ */ i(Q, { value: x.logId }),
						/* @__PURE__ */ i(Y, {
							value: x.raw,
							label: "事件详情"
						})
					] }) : /* @__PURE__ */ i(X, { title: "选择事件查看详情" })
				})]
			}),
			/* @__PURE__ */ a("section", {
				ref: e.useCallback((e) => {
					o && e?.scrollIntoView?.({ block: "start" });
				}, [o]),
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ i("h3", {
						className: "text-sm font-semibold",
						children: "服务器公共日志搜索"
					}),
					/* @__PURE__ */ a("form", {
						className: "flex flex-wrap gap-2",
						onSubmit: (e) => {
							e.preventDefault(), n.logs(C, T);
						},
						children: [
							/* @__PURE__ */ a(G, {
								"aria-label": "日志查询方式",
								value: T ? "id" : "text",
								onChange: (e) => E(e.currentTarget.value === "id"),
								children: [/* @__PURE__ */ i("option", {
									value: "id",
									children: "日志 ID / 任务 ID"
								}), /* @__PURE__ */ i("option", {
									value: "text",
									children: "关键词"
								})]
							}),
							/* @__PURE__ */ i(He, {
								"aria-label": "日志查询",
								className: "min-w-40 flex-1",
								value: C,
								onChange: (e) => w(e.currentTarget.value),
								placeholder: T ? "填写完整日志 ID 或任务 ID" : "1 至 128 字节搜索词"
							}),
							/* @__PURE__ */ i(K, {
								type: "submit",
								disabled: !!t.busy || !C.trim(),
								children: "查询日志"
							}),
							t.logId && /* @__PURE__ */ i(K, {
								onClick: () => {
									E(!0), w(t.logId ?? "");
								},
								children: "带入最近日志 ID"
							})
						]
					}),
					k.limited === !0 && /* @__PURE__ */ i("p", {
						className: "text-[13px] text-[color:var(--warning)]",
						children: "结果已截断，仅展示公开搜索返回的有界条目。"
					}),
					t.logs !== null && /* @__PURE__ */ i("div", {
						className: "max-h-72 overflow-auto",
						children: c(k.entries).length ? c(k.entries).map((e, t) => {
							let n = s(e);
							return /* @__PURE__ */ a("article", {
								className: "space-y-1 border-b border-[var(--hairline)] py-2 text-[13px]",
								children: [
									/* @__PURE__ */ a("div", {
										className: "flex flex-wrap gap-2",
										children: [
											/* @__PURE__ */ i(q, {
												warning: l(n.level).toLowerCase() === "error",
												children: l(n.level)
											}),
											/* @__PURE__ */ i("time", {
												className: "text-xs text-[color:var(--text-muted)]",
												children: l(n.timestamp)
											}),
											/* @__PURE__ */ i("code", {
												className: "text-xs",
												children: l(n.code)
											})
										]
									}),
									/* @__PURE__ */ i("p", {
										className: "break-all",
										children: l(n.message)
									}),
									/* @__PURE__ */ i(Q, { value: l(n.log_id) || null })
								]
							}, t);
						}) : /* @__PURE__ */ i("p", {
							className: "py-3 text-[13px] text-[color:var(--text-muted)]",
							children: "未找到匹配的公开日志，不能据此推断业务没有运行。"
						})
					})
				]
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/tree-utils.ts
function st(e, t) {
	let n = new Map(t.map((e) => [e.id, e])), r = /* @__PURE__ */ new Set([e.id]), i = e.parentId, a = 0;
	for (; i && a < 32 && !r.has(i);) r.add(i), a++, i = n.get(i)?.parentId ?? null;
	return a;
}
function ct(e, t, n, r) {
	let i = new Map(e.map((e) => [e.id, e])), a = e.filter((e) => (!t.name || `${e.name} ${e.id}`.toLocaleLowerCase().includes(t.name.toLocaleLowerCase())) && (!t.role || e.role === t.role) && (!t.hidden || l(e.raw.hidden) === t.hidden) && (!t.disabled || l(e.raw.disabled) === t.disabled) && (!r || r.includes(e.id))), o = !!(t.name || t.role || t.hidden || t.disabled || r), s = new Set(a.map((e) => e.id));
	if (o) for (let e of a) {
		let t = e.parentId, n = /* @__PURE__ */ new Set();
		for (; t && !n.has(t);) n.add(t), s.add(t), t = i.get(t)?.parentId ?? null;
	}
	return e.filter((e) => {
		if (!s.has(e.id)) return !1;
		if (o) return !0;
		let t = e.parentId, r = /* @__PURE__ */ new Set();
		for (; t && !r.has(t);) {
			if (n.has(t)) return !1;
			r.add(t), t = i.get(t)?.parentId ?? null;
		}
		return !0;
	});
}
//#endregion
//#region examples/browser-debugger/src/tree-view.tsx
var lt = (e) => e === "yes" ? "是" : e === "no" ? "否" : "未知";
function ut({ state: t, controller: n }) {
	let [o, u] = e.useState(""), [d, p] = e.useState(""), [m, h] = e.useState(""), [g, _] = e.useState(""), [v, y] = e.useState(/* @__PURE__ */ new Set()), [b, x] = e.useState(!1), [S, C] = e.useState(!1), [w, T] = e.useState(""), [E, D] = e.useState("click"), [O, k] = e.useState("{\"query\":{\"role\":\"button\"},\"condition\":\"exists\"}"), [A, j] = e.useState(""), [M, N] = e.useState(""), [P, F] = e.useState(""), I = t.tree?.nodes ?? [], L = ct(I, {
		name: o,
		role: d,
		hidden: m,
		disabled: g
	}, v, t.queries), R = I.find((e) => e.id === t.selectedNodeId), z = t.stale || !t.connected || !t.sessionId || !!t.busy, B = s(s(t.inspection).capabilities), ee = e.useRef(null);
	e.useEffect(() => {
		let e = ee.current, t = e?.querySelector("[aria-selected=\"true\"]");
		if (!e || !t) return;
		let n = e.getBoundingClientRect(), r = t.getBoundingClientRect();
		r.top < n.top ? e.scrollTop -= n.top - r.top : r.bottom > n.bottom && (e.scrollTop += r.bottom - n.bottom);
	}, [t.selectedNodeId, t.tree?.id]), e.useEffect(() => {
		x(!1), C(!1), T("");
	}, [
		t.selectedNodeId,
		t.rootId,
		t.sessionId
	]);
	function te(e) {
		y((t) => {
			let n = new Set(t);
			return n.has(e.id) ? n.delete(e.id) : n.add(e.id), n;
		});
	}
	function V(e, t) {
		try {
			let n = f(e);
			F(""), t(n);
		} catch (e) {
			F(e instanceof Error ? e.message : "JSON 无效");
		}
	}
	let H = s(s(t.tree?.raw).page), ne = s(s(t.tree?.raw).coverage);
	return /* @__PURE__ */ a("div", {
		className: "flex min-h-0 flex-1 flex-col gap-3",
		children: [
			/* @__PURE__ */ a("div", {
				className: "flex flex-wrap items-center gap-2",
				children: [
					/* @__PURE__ */ a("label", {
						className: "flex min-w-0 items-center gap-2 text-[13px]",
						children: ["挂载根", /* @__PURE__ */ a(G, {
							"aria-label": "挂载根",
							value: t.rootId,
							disabled: t.stale || !!t.busy,
							onChange: (e) => n.setRoot(e.currentTarget.value),
							children: [/* @__PURE__ */ i("option", {
								value: "",
								children: t.roots.length > 1 ? "请明确选择挂载根" : "暂无挂载根"
							}), t.roots.map((e) => /* @__PURE__ */ a("option", {
								value: e.id,
								children: [
									e.label || e.id,
									" · ",
									e.id
								]
							}, e.id))]
						})]
					}),
					/* @__PURE__ */ i(K, {
						disabled: z || t.roots.length > 1 && !t.rootId,
						onClick: () => void n.tree(),
						children: "读取新快照"
					}),
					/* @__PURE__ */ i(K, {
						disabled: z || B.pick === !1,
						title: B.pick === !1 ? "宿主未提供公开拾取能力" : "点击插件节点；Esc 取消",
						onClick: () => void n.action("pick", null, "", !1, !1),
						children: "拾取节点"
					}),
					/* @__PURE__ */ i(K, {
						disabled: z,
						onClick: () => void n.overview(),
						children: "公开槽位与路由"
					}),
					t.tree && /* @__PURE__ */ i(q, {
						warning: t.stale,
						children: t.stale ? "已过期 · 只读" : "只读观测快照"
					})
				]
			}),
			/* @__PURE__ */ i("p", {
				className: "rounded-md bg-[var(--muted)] px-3 py-2 text-[13px] text-[color:var(--text-muted)]",
				children: "可观测节点不等于公开插入槽位。隐藏、遮挡和虚拟内容可能未知；不完整采集不能证明节点不存在。"
			}),
			t.target?.kind === "server" ? /* @__PURE__ */ i(X, {
				title: "服务器目标不提供浏览器 UI 树",
				children: "可以检查公开服务、查询事件和服务器日志，试调用仍沿原任务执行。"
			}) : t.tree ? /* @__PURE__ */ a("div", {
				className: "grid min-h-80 flex-1 grid-cols-[minmax(190px,28%)_minmax(0,1fr)] gap-4 max-[700px]:grid-cols-1",
				children: [/* @__PURE__ */ a("section", {
					"aria-label": "UI 结构树",
					className: "flex min-h-0 flex-col rounded-lg border border-[var(--hairline)]",
					children: [
						/* @__PURE__ */ a("div", {
							className: "space-y-2 border-b border-[var(--hairline)] p-3",
							children: [/* @__PURE__ */ i(He, {
								className: "w-full",
								placeholder: "搜索名称或节点 ID",
								"aria-label": "搜索节点",
								value: o,
								onChange: (e) => u(e.currentTarget.value)
							}), /* @__PURE__ */ a("details", {
								className: "text-[13px] text-[color:var(--text-muted)]",
								children: [
									/* @__PURE__ */ i("summary", {
										className: "cursor-pointer",
										children: "高级筛选与语义查询"
									}),
									/* @__PURE__ */ a("div", {
										className: "mt-2 grid grid-cols-2 gap-2",
										children: [/* @__PURE__ */ a(G, {
											"aria-label": "语义角色",
											value: d,
											onChange: (e) => p(e.currentTarget.value),
											children: [/* @__PURE__ */ i("option", {
												value: "",
												children: "全部角色"
											}), [...new Set(I.map((e) => e.role))].filter(Boolean).map((e) => /* @__PURE__ */ i("option", { children: e }, e))]
										}), /* @__PURE__ */ a(G, {
											"aria-label": "隐藏状态",
											value: m,
											onChange: (e) => h(e.currentTarget.value),
											children: [
												/* @__PURE__ */ i("option", {
													value: "",
													children: "全部隐藏状态"
												}),
												/* @__PURE__ */ i("option", {
													value: "yes",
													children: "已隐藏"
												}),
												/* @__PURE__ */ i("option", {
													value: "no",
													children: "未隐藏"
												}),
												/* @__PURE__ */ i("option", {
													value: "unknown",
													children: "隐藏未知"
												})
											]
										})]
									}),
									/* @__PURE__ */ a(G, {
										"aria-label": "禁用状态",
										className: "w-full",
										value: g,
										onChange: (e) => _(e.currentTarget.value),
										children: [
											/* @__PURE__ */ i("option", {
												value: "",
												children: "全部禁用状态"
											}),
											/* @__PURE__ */ i("option", {
												value: "yes",
												children: "已禁用"
											}),
											/* @__PURE__ */ i("option", {
												value: "no",
												children: "未禁用"
											}),
											/* @__PURE__ */ i("option", {
												value: "unknown",
												children: "禁用未知"
											})
										]
									}),
									/* @__PURE__ */ a("div", {
										className: "flex flex-wrap gap-2",
										children: [/* @__PURE__ */ i(K, {
											disabled: z,
											onClick: () => void n.query({
												...o ? { name: o } : {},
												...d ? { role: d } : {},
												...m ? { hidden: m } : {},
												...g ? { disabled: g } : {},
												limit: 500
											}),
											children: "按语义查询"
										}), t.queries && /* @__PURE__ */ i(K, {
											onClick: () => n.clearQuery(),
											children: "清除查询"
										})]
									})
								]
							})]
						}),
						/* @__PURE__ */ a("ul", {
							ref: ee,
							role: "tree",
							"aria-label": "已观测节点",
							className: "min-h-44 flex-1 overflow-auto p-2",
							children: [L.map((e, r) => {
								let o = I.some((t) => t.parentId === e.id), s = { "--df-depth": `${8 + st(e, I) * 14}px` };
								return /* @__PURE__ */ a("li", {
									role: "none",
									className: "flex items-center",
									children: [o && /* @__PURE__ */ i(W, {
										variant: "icon",
										"aria-label": `${v.has(e.id) ? "展开" : "折叠"} ${e.name || e.role}`,
										className: "size-6 shrink-0 rounded text-[color:var(--text-muted)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2!",
										onClick: () => te(e),
										children: v.has(e.id) ? "▸" : "▾"
									}), /* @__PURE__ */ a(W, {
										variant: "row",
										role: "treeitem",
										"aria-selected": e.id === t.selectedNodeId,
										"aria-level": st(e, I) + 1,
										"aria-expanded": o ? !v.has(e.id) : void 0,
										style: s,
										className: `${e.id === t.selectedNodeId ? "bg-[var(--studio-selected)]" : "hover:bg-[var(--surface-hover)]"} min-h-9 min-w-0 flex-1 rounded py-2 pr-2 pl-[var(--df-depth)] text-left text-[13px] text-[color:var(--foreground)] focus-visible:-outline-offset-2!`,
										title: `${e.role} · ${e.name}\n${e.id}`,
										onClick: () => n.setNode(e.id),
										onKeyDown: (t) => {
											let i = t.key === "ArrowDown" ? 1 : t.key === "ArrowUp" ? -1 : 0, a = L[r + i];
											i && a && (t.preventDefault(), n.setNode(a.id), (t.currentTarget.closest("[role=tree]")?.querySelectorAll("[role=treeitem]"))?.[r + i]?.focus()), (t.key === "ArrowLeft" || t.key === "ArrowRight") && o && (t.preventDefault(), y((n) => {
												let r = new Set(n);
												return t.key === "ArrowLeft" ? r.add(e.id) : r.delete(e.id), r;
											}));
										},
										children: [/* @__PURE__ */ i("span", {
											className: "block truncate font-medium",
											children: e.name || e.role || e.raw.tag?.toString() || "未命名节点"
										}), /* @__PURE__ */ a("span", {
											className: "block truncate text-xs text-[color:var(--text-muted)]",
											children: [
												e.role,
												" · ",
												e.id
											]
										})]
									})]
								}, e.id);
							}), !L.length && /* @__PURE__ */ i("li", {
								className: "p-3 text-[13px] text-[color:var(--text-muted)]",
								children: "当前页没有匹配节点。"
							})]
						}),
						/* @__PURE__ */ a("div", {
							className: "border-t border-[var(--hairline)] p-2 text-xs text-[color:var(--text-muted)]",
							children: [
								"已加载 ",
								I.length,
								" / ",
								typeof H.total == "number" ? H.total : I.length,
								" 节点",
								typeof H.nextOffset == "number" && /* @__PURE__ */ i(K, {
									disabled: z,
									onClick: () => void n.nextTreePage(),
									children: "加载下一页"
								})
							]
						})
					]
				}), /* @__PURE__ */ a("section", {
					"aria-label": "节点详情",
					className: "min-h-0 space-y-3 overflow-auto rounded-lg border border-[var(--hairline)] p-4",
					children: [R ? /* @__PURE__ */ a(r, { children: [
						/* @__PURE__ */ a("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [
								/* @__PURE__ */ i("h3", {
									className: "text-[15px] font-semibold",
									children: R.name || R.role
								}),
								/* @__PURE__ */ i(q, { children: l(R.raw.kind, "节点") }),
								t.stale && /* @__PURE__ */ i(q, {
									warning: !0,
									children: "当时观测 · 已过期"
								})
							]
						}),
						/* @__PURE__ */ a("dl", { children: [
							/* @__PURE__ */ i(Z, {
								label: "节点 ID",
								children: /* @__PURE__ */ i("code", { children: R.id })
							}),
							/* @__PURE__ */ i(Z, {
								label: "节点引用",
								children: /* @__PURE__ */ a("code", { children: [
									"g",
									R.generation,
									" / r",
									R.revision
								] })
							}),
							/* @__PURE__ */ i(Z, {
								label: "所属表面",
								children: /* @__PURE__ */ i("code", { children: l(R.raw.surfaceId, "未提供") })
							}),
							/* @__PURE__ */ i(Z, {
								label: "语义角色",
								children: R.role || "未提供"
							}),
							/* @__PURE__ */ a(Z, {
								label: "状态证据",
								children: [
									"隐藏 ",
									lt(R.raw.hidden),
									" · 禁用 ",
									lt(R.raw.disabled),
									" · 可见 ",
									lt(R.raw.visible)
								]
							}),
							/* @__PURE__ */ a(Z, {
								label: "动作约束",
								children: [
									l(R.raw.actionPolicy, "unknown"),
									" · ",
									R.raw.confirmationRequired ? "需要原操作确认" : "仍需本次显式动作"
								]
							}),
							/* @__PURE__ */ i(Z, {
								label: "插入能力",
								children: "仅公开槽位可接入；此节点不授予插入权限"
							})
						] }),
						/* @__PURE__ */ a("div", {
							className: "flex flex-wrap gap-2",
							children: [/* @__PURE__ */ i(K, {
								disabled: z,
								onClick: () => void n.action("highlight", R, "", !1, !1),
								children: "临时高亮"
							}), /* @__PURE__ */ i(q, {
								warning: R.raw.opaque === !0,
								children: R.raw.opaque ? "不透明内容" : "仅观测 DOM"
							})]
						}),
						/* @__PURE__ */ a("div", {
							className: "space-y-3 rounded-md bg-[var(--muted)] p-3",
							children: [
								/* @__PURE__ */ i("h4", {
									className: "text-sm font-medium",
									children: "显式节点动作"
								}),
								/* @__PURE__ */ a(G, {
									"aria-label": "节点动作类型",
									value: E,
									onChange: (e) => {
										D(e.currentTarget.value), x(!1), C(!1);
									},
									children: [
										/* @__PURE__ */ i("option", {
											value: "click",
											children: "点击"
										}),
										/* @__PURE__ */ i("option", {
											value: "fill",
											children: "填值"
										}),
										/* @__PURE__ */ i("option", {
											value: "select",
											children: "选择选项"
										}),
										/* @__PURE__ */ i("option", {
											value: "scroll",
											children: "滚动至节点"
										})
									]
								}),
								(E === "fill" || E === "select") && /* @__PURE__ */ i(Ee, {
									"aria-label": E === "select" ? "选项值，每行一项" : "填充值",
									className: "min-h-20 w-full",
									value: w,
									onChange: (e) => {
										T(e.currentTarget.value), x(!1), C(!1);
									},
									placeholder: E === "select" ? "每行一个选项值" : "原生输入框的新值"
								}),
								/* @__PURE__ */ i(J, {
									disabled: t.stale,
									checked: b,
									onChange: x,
									children: "确认对此节点执行本次动作"
								}),
								/* @__PURE__ */ i(J, {
									disabled: t.stale,
									checked: S,
									onChange: C,
									children: "允许未知副作用，可能间接影响设备或外部资源"
								}),
								/* @__PURE__ */ i(K, {
									disabled: z || !b || !S,
									primary: !0,
									onClick: () => {
										n.action(E, R, w, b, S), x(!1), C(!1);
									},
									children: "执行一次"
								})
							]
						}),
						/* @__PURE__ */ i(Y, {
							value: R.raw.layout ?? null,
							label: "布局与裁切证据"
						}),
						/* @__PURE__ */ i(Y, {
							value: R.raw,
							label: "节点属性与元数据"
						})
					] }) : s(t.result).source === "host-dom" ? /* @__PURE__ */ i(at, { value: t.result }) : /* @__PURE__ */ i(X, {
						title: "选择左侧节点查看详情",
						children: "节点标识与修订绑定当前快照；读取新快照后动作仍由宿主核验。"
					}), /* @__PURE__ */ a("p", {
						className: "text-xs text-[color:var(--text-muted)]",
						children: [
							"快照 ",
							/* @__PURE__ */ i("code", { children: t.tree.id }),
							" · ",
							new Date(t.tree.observedAt).toLocaleString(),
							" · 覆盖 ",
							l(ne.completeness, "未知"),
							c(ne.truncation).length ? " · 已截断" : ""
						]
					})]
				})]
			}) : /* @__PURE__ */ i(X, {
				title: t.roots.length ? "尚未读取此挂载根的快照" : "目标未提供已实例化的挂载根",
				children: t.roots.length > 1 ? "选择一个挂载根，再读取结构树。" : "未打开页面不会生成 UI 树。可以查询公开目录或在原业务入口打开页面后刷新检查。"
			}),
			t.target?.kind === "browser" && /* @__PURE__ */ a("details", {
				className: "rounded-lg border border-[var(--hairline)] p-3 text-[13px]",
				children: [
					/* @__PURE__ */ i("summary", {
						className: "cursor-pointer font-medium",
						children: "快照差异与结构断言"
					}),
					/* @__PURE__ */ a("div", {
						className: "mt-3 flex flex-wrap items-center gap-2",
						children: [
							/* @__PURE__ */ a("label", { children: ["差异前 ", /* @__PURE__ */ a(G, {
								"aria-label": "差异前快照",
								value: A,
								onChange: (e) => j(e.currentTarget.value),
								children: [/* @__PURE__ */ i("option", {
									value: "",
									children: "选择快照"
								}), t.trees.map((e) => /* @__PURE__ */ i("option", { children: e.id }, e.id))]
							})] }),
							/* @__PURE__ */ a("label", { children: ["差异后 ", /* @__PURE__ */ a(G, {
								"aria-label": "差异后快照",
								value: M,
								onChange: (e) => N(e.currentTarget.value),
								children: [/* @__PURE__ */ i("option", {
									value: "",
									children: "选择快照"
								}), t.trees.map((e) => /* @__PURE__ */ i("option", { children: e.id }, e.id))]
							})] }),
							/* @__PURE__ */ i(K, {
								disabled: z || !A || !M || A === M,
								onClick: () => void n.diff(A, M),
								children: "比较差异"
							})
						]
					}),
					/* @__PURE__ */ a("label", {
						className: "mt-3 block text-[color:var(--text-muted)]",
						children: ["断言 JSON", /* @__PURE__ */ i(Ee, {
							"aria-label": "结构断言 JSON",
							className: "mt-1 min-h-20 w-full font-mono",
							value: O,
							onChange: (e) => k(e.currentTarget.value)
						})]
					}),
					/* @__PURE__ */ i("p", {
						className: "my-2 text-xs text-[color:var(--text-muted)]",
						children: "支持 exists / absent / count / enabled / visible / valid 及布局条件；布局证据不足时返回无法判定。"
					}),
					P && /* @__PURE__ */ i("p", {
						role: "alert",
						className: "text-[color:var(--destructive)]",
						children: P
					}),
					/* @__PURE__ */ i(K, {
						disabled: z || !t.rootId,
						onClick: () => V(O, n.assertion),
						children: "执行断言"
					})
				]
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/targets-view.tsx
function dt(t) {
	let [n, r] = e.useState("");
	return e.useEffect(() => {
		if (!t || typeof window > "u") return;
		let e = (e) => "/" + e.replace(/\?.*$/, "").replace(/^#?\/?/, "").replace(/\/+$/, ""), n = () => {
			let n = e(window.location.hash), i = t.catalog().pages.filter((t) => e(t.route) === n);
			r(i.length === 1 ? i[0].pluginId : "");
		};
		n();
		let i = t.subscribe(n);
		return window.addEventListener("hashchange", n), () => {
			window.removeEventListener("hashchange", n), i();
		};
	}, [t]), n;
}
function ft({ state: t, controller: n, narrow: r, ui: o }) {
	let s = dt(o), [c, l] = e.useState(""), [u, d] = e.useState(!1), [f, p] = e.useState({}), m = t.requested, h = new Set(t.observers.map((e) => g(e.target))), [_, v] = e.useState(() => m ? [] : P(t.observers.map((e) => e.target), t.instanceId).map((e) => F(e.components))), y = P(t.targets, t.instanceId).filter((e) => !m || e.components.some((e) => m.candidates.some((t) => t.kind === e.kind && t.pluginId === e.pluginId))).map((e) => {
		let n = e.components.find((e) => e.instanceId && h.has(g(e)))?.instanceId, r = f[e.key] || n || e.preferred, i = e.members(r), a = F(i), o = i.length > 0 && i.every((e) => h.has(g(e))), s = i.some((e) => t.observers.some((t) => g(t.target) === g(e) && t.issue) || t.stale && t.target && g(t.target) === g(e));
		return {
			...e,
			instance: r,
			targets: i,
			selection: a,
			running: o,
			offline: s,
			ready: !e.windows.length || !!(r && e.windows.includes(r))
		};
	});
	e.useEffect(() => {
		if (!m) return;
		let e = y.filter((e) => e.ready);
		v(e.length === 1 ? [e[0].selection] : []);
	}, [m, t.targets]);
	let b = !m && t.instanceId && y.find((e) => e.components.some((e) => e.kind === "browser" && e.instanceId === t.instanceId && e.pluginId === s)), x = _.flatMap((e) => y.filter((t) => t.ready && t.selection === e)), S = c.trim().toLowerCase(), C = y.filter((e) => e.name.toLowerCase().includes(S) || e.components.some((e) => e.pluginId.toLowerCase().includes(S) || e.installationId?.toLowerCase().includes(S))).sort((e, t) => Number(t.running) - Number(e.running) || e.name.localeCompare(t.name, "zh-CN")), w = (e) => v((t) => t.includes(e) ? t.filter((t) => t !== e) : [...t, e]), T = !!t.busy, E = /* @__PURE__ */ i(He, {
		className: r ? "w-full" : "w-[42%]",
		"aria-label": "筛选插件",
		value: c,
		onChange: (e) => l(e.currentTarget.value),
		placeholder: "搜索插件名称或 ID"
	});
	return /* @__PURE__ */ a("div", {
		className: `${r ? "flex-col" : ""} flex min-h-0 flex-1 [container-type:inline-size]`,
		children: [/* @__PURE__ */ a("section", {
			className: "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto",
			children: [/* @__PURE__ */ a("div", {
				className: `${r ? "p-3" : "px-6 py-5"} space-y-3`,
				children: [
					/* @__PURE__ */ a("div", {
						className: "flex flex-wrap items-center gap-3",
						children: [
							/* @__PURE__ */ i("h2", {
								className: "text-xl font-semibold",
								children: "选择插件"
							}),
							/* @__PURE__ */ a("span", {
								className: "mr-auto font-mono text-xs font-medium text-[color:var(--text-muted)]",
								"aria-live": "polite",
								children: [
									C.length,
									" / ",
									y.length
								]
							}),
							!r && E,
							/* @__PURE__ */ a(W, {
								disabled: T,
								onClick: () => void n.refreshTargets(),
								children: [/* @__PURE__ */ i(U, { name: "refresh" }), "刷新列表"]
							})
						]
					}),
					m && /* @__PURE__ */ a("div", {
						className: "flex items-center gap-2 text-[13px]",
						children: ["来自资源市场", /* @__PURE__ */ i(K, {
							onClick: () => n.clearRequested(),
							children: "显示全部插件"
						})]
					}),
					b && /* @__PURE__ */ i(Ae, {
						label: b.name,
						icon: /* @__PURE__ */ i(U, {
							name: "browser",
							size: 19
						}),
						children: /* @__PURE__ */ a(W, {
							disabled: T || !t.connected || t.stale,
							onClick: () => void n.selectMany(b.members(t.instanceId)),
							children: ["调试当前页", /* @__PURE__ */ i(U, { name: "arrow" })]
						})
					}),
					r && E
				]
			}), /* @__PURE__ */ a("div", {
				className: `${r ? "px-3" : "px-6"} min-h-20 flex-1 overflow-y-auto overscroll-contain`,
				children: [!C.length && /* @__PURE__ */ i(X, {
					title: y.length ? "没有匹配的插件" : m ? "候选插件尚未运行" : "暂无可调试插件",
					children: y.length ? /* @__PURE__ */ i(K, {
						onClick: () => l(""),
						children: "清除筛选"
					}) : "请确认插件已启用，再刷新列表。"
				}), C.map((e) => {
					let { selection: r, name: o, running: s, offline: c, ready: l } = e, u = _.includes(r);
					return /* @__PURE__ */ a(je, {
						selected: u,
						children: [
							/* @__PURE__ */ a("label", {
								className: "flex min-w-28 flex-1 cursor-pointer items-center gap-3",
								children: [/* @__PURE__ */ i(Se, {
									"aria-label": `选择 ${o}`,
									checked: u,
									disabled: !l || T,
									onChange: () => w(r)
								}), /* @__PURE__ */ a("span", {
									className: "min-w-0 flex-1",
									children: [/* @__PURE__ */ i("span", {
										className: "block break-all text-sm font-semibold",
										children: o
									}), /* @__PURE__ */ a("span", {
										className: "mt-0.5 block font-mono text-xs text-[color:var(--text-muted)]",
										children: [e.version && `v${e.version}`, e.windows.length === 1 && e.instance !== t.instanceId && " · 其他窗口"]
									})]
								})]
							}),
							e.windows.length > 1 && /* @__PURE__ */ a(G, {
								"aria-label": `${o} 的窗口`,
								value: e.instance ?? "",
								disabled: T,
								onChange: (t) => {
									let n = t.currentTarget.value;
									p((t) => ({
										...t,
										[e.key]: n
									})), u && v((t) => t.map((t) => t === r ? F(e.members(n)) : t));
								},
								children: [/* @__PURE__ */ i("option", {
									disabled: !0,
									value: "",
									children: "选择窗口"
								}), e.windows.map((e, n) => /* @__PURE__ */ i("option", {
									value: e,
									title: e,
									children: e === t.instanceId ? "当前窗口" : "窗口 " + (n + 1)
								}, e))]
							}),
							(s || u || m) && /* @__PURE__ */ i(Le, {
								tone: c ? "error" : s ? "success" : "neutral",
								children: c ? "观察异常" : s ? "调试中" : u ? "准备调试" : "待选择"
							}),
							/* @__PURE__ */ a(W, {
								disabled: T || !l,
								onClick: () => void n.selectMany(e.targets),
								children: ["单独调试", /* @__PURE__ */ i(U, { name: "arrow" })]
							})
						]
					}, e.key);
				})]
			})]
		}), /* @__PURE__ */ a(Me, {
			title: "联调范围",
			count: x.length,
			compact: r,
			expanded: u,
			onToggle: () => d(!u),
			tools: x.length > 0 && /* @__PURE__ */ i(W, {
				onClick: () => v([]),
				className: "text-[color:var(--text-muted)]",
				children: "清空"
			}),
			action: /* @__PURE__ */ a(Ue, {
				disabled: !x.length || T,
				onClick: () => void n.selectMany(x.flatMap((e) => e.targets)),
				children: [
					/* @__PURE__ */ i(U, { name: "play" }),
					"开始调试 (",
					x.length,
					")"
				]
			}),
			children: [!x.length && /* @__PURE__ */ a("div", {
				className: "flex h-full flex-col items-center justify-center gap-3 text-[color:var(--text-muted)]",
				children: [/* @__PURE__ */ i(U, {
					name: "layers",
					size: 28
				}), /* @__PURE__ */ i("p", {
					className: "text-[13px]",
					children: "勾选插件，一起查看调用记录。"
				})]
			}), x.map((e, t) => /* @__PURE__ */ i(Ne, {
				index: t,
				label: e.name,
				onRemove: () => w(e.selection)
			}, e.key))]
		})]
	});
}
function pt({ state: e, controller: t }) {
	let n = s(e.overview), r = s(n.page), o = c(s(e.inspection).slot_catalog), u = c(s(e.inspection).mount_catalog), d = c(n.nodes).length ? c(n.nodes) : [...o.map((e) => ({
		kind: "slot",
		catalog: e
	})), ...u.map((e) => ({
		kind: "mount",
		catalog: e
	}))];
	return /* @__PURE__ */ a("section", {
		className: "space-y-3",
		children: [
			/* @__PURE__ */ a("div", {
				className: "flex flex-wrap items-center gap-2",
				children: [/* @__PURE__ */ i("h2", {
					className: "mr-auto text-[15px] font-semibold",
					children: "公开槽位、路由与挂载目录"
				}), /* @__PURE__ */ i(K, {
					disabled: !e.sessionId || e.stale || !!e.busy,
					onClick: () => void t.overview(),
					children: "读取目录"
				})]
			}),
			/* @__PURE__ */ i("p", {
				className: "rounded-md bg-[var(--muted)] p-3 text-[13px] text-[color:var(--text-muted)]",
				children: "目录证据 catalog-only。槽位可用于公开贡献；路由仅作宿主明确允许的导航；未实例化条目不推导 DOM。"
			}),
			d.length ? /* @__PURE__ */ i("div", {
				className: "space-y-2",
				children: d.map((n, r) => {
					let o = s(n), c = s(o.catalog), u = l(c.id) || l(c.path) || l(c.contribution_id) || `条目 ${r + 1}`;
					return /* @__PURE__ */ a("article", {
						className: "rounded-lg border border-[var(--hairline)] p-3",
						children: [
							/* @__PURE__ */ a("div", {
								className: "flex flex-wrap items-center gap-2",
								children: [/* @__PURE__ */ i(q, { children: l(o.kind, "目录") }), /* @__PURE__ */ i("strong", {
									className: "break-all text-sm",
									children: l(c.label) || u
								})]
							}),
							/* @__PURE__ */ a("p", {
								className: "my-2 break-all text-xs text-[color:var(--text-muted)]",
								children: [
									u,
									" · ",
									c.mounted === !0 || c.mounted_by_target === !0 ? "当次证据：已挂载" : c.instantiated === !0 ? "已实例化" : "未观测到实例化",
									c.slot_id === null ? " · 非插入槽位" : ""
								]
							}),
							o.kind === "route" && l(c.path) && /* @__PURE__ */ i(mt, {
								path: l(c.path),
								controller: t,
								disabled: e.stale || !!e.busy
							}),
							/* @__PURE__ */ i(Y, {
								value: c,
								label: "目录证据"
							})
						]
					}, `${l(o.kind)}:${u}:${r}`);
				})
			}) : /* @__PURE__ */ i(X, {
				title: "尚未读取公开目录",
				children: "先选择目标并读取目录。普通 DOM 节点与面板不自动成为插入槽位。"
			}),
			typeof r.total == "number" && /* @__PURE__ */ a("p", {
				className: "text-xs text-[color:var(--text-muted)]",
				children: [
					"目录总数 ",
					r.total,
					" · ",
					typeof r.nextOffset == "number" ? "仍有后续分页" : "当前目录页已到末尾"
				]
			}),
			typeof r.nextOffset == "number" && /* @__PURE__ */ i(K, {
				disabled: e.stale || !!e.busy,
				onClick: () => void t.overview(Number(r.nextOffset)),
				children: "下一页目录"
			})
		]
	});
}
function mt({ path: t, controller: n, disabled: r }) {
	let [o, s] = e.useState(!1);
	return /* @__PURE__ */ a("div", {
		className: "my-2 flex flex-wrap items-center gap-2",
		children: [/* @__PURE__ */ a("label", {
			className: "inline-flex items-center gap-2 text-[13px]",
			children: [/* @__PURE__ */ i(Se, {
				checked: o,
				onChange: (e) => s(e.currentTarget.checked)
			}), "确认导航到此公开路由"]
		}), /* @__PURE__ */ i(K, {
			disabled: r || !o,
			onClick: () => {
				n.navigate(t, o), s(!1);
			},
			children: "导航"
		})]
	});
}
//#endregion
//#region examples/browser-debugger/src/schema.ts
function ht(e, t = 0) {
	let n = s(e);
	if (n.default !== void 0) return d(n.default);
	if (n.const !== void 0) return d(n.const);
	if (c(n.enum).length) return d(c(n.enum)[0]);
	if (t > 12) return null;
	if (n.type === "object" || n.properties) {
		let e = new Set(c(n.required));
		return Object.fromEntries(Object.entries(s(n.properties)).filter(([t, n]) => e.has(t) || s(n).default !== void 0).map(([e, n]) => [e, ht(d(n), t + 1)]));
	}
	return n.type === "array" ? [] : n.type === "boolean" ? !1 : n.type === "number" || n.type === "integer" ? typeof n.minimum == "number" ? n.minimum : 0 : n.type === "null" ? null : n.type === "string" ? "" : {};
}
function gt(e, t, n = "输入", r = 0) {
	if (t === !1) return [`${n}不接受任何值`];
	if (r > 32) return [`${n}模式嵌套过深，请使用简化参数`];
	let i = s(t), a = [];
	Array.isArray(i.enum) && !i.enum.some((t) => JSON.stringify(t) === JSON.stringify(e)) && a.push(`${n}必须来自枚举`), i.const !== void 0 && JSON.stringify(i.const) !== JSON.stringify(e) && a.push(`${n}必须符合固定值`);
	let o = Array.isArray(i.type) ? i.type : typeof i.type == "string" ? [i.type] : [];
	if (o.length && !o.some((t) => t === "null" ? e === null : t === "array" ? Array.isArray(e) : t === "object" ? x(e) : t === "integer" ? typeof e == "number" && Number.isInteger(e) : typeof e === t)) return [`${n}类型应为 ${o.join(" / ")}`];
	if (x(e)) {
		let t = s(i.properties);
		for (let t of c(i.required)) typeof t == "string" && !(t in e) && a.push(`${n}.${t}为必填项`);
		for (let [o, s] of Object.entries(e)) t[o] === void 0 ? i.additionalProperties === !1 && a.push(`${n}.${o}不允许额外字段`) : a.push(...gt(s, d(t[o]), `${n}.${o}`, r + 1));
	}
	return Array.isArray(e) && (typeof i.minItems == "number" && e.length < i.minItems && a.push(`${n}条目不足`), typeof i.maxItems == "number" && e.length > i.maxItems && a.push(`${n}条目过多`), i.items !== void 0 && e.forEach((e, t) => a.push(...gt(e, d(i.items), `${n}[${t}]`, r + 1)))), typeof e == "number" && (typeof i.minimum == "number" && e < i.minimum && a.push(`${n}小于 ${i.minimum}`), typeof i.maximum == "number" && e > i.maximum && a.push(`${n}大于 ${i.maximum}`)), typeof e == "string" && (typeof i.minLength == "number" && [...e].length < i.minLength && a.push(`${n}长度不足`), typeof i.maxLength == "number" && [...e].length > i.maxLength && a.push(`${n}长度超限`)), a;
}
function _t(e) {
	let t = s(e);
	return !t.$ref && !t.anyOf && !t.oneOf && !t.allOf && (t.type === "object" || t.properties !== void 0);
}
var vt = (e) => l(s(e).title) || l(s(e).description);
//#endregion
//#region examples/browser-debugger/src/invoke-view.tsx
function yt({ value: t, onChange: n, onError: r, label: a }) {
	let [o, s] = e.useState(JSON.stringify(t, null, 2));
	return /* @__PURE__ */ i(Ee, {
		"aria-label": a,
		className: "min-h-28 w-full font-mono",
		value: o,
		onChange: (e) => {
			s(e.currentTarget.value);
			try {
				n(f(e.currentTarget.value)), r("");
			} catch (e) {
				r(e instanceof Error ? e.message : "JSON 无效");
			}
		}
	});
}
function bt({ name: t, schema: n, value: r, required: o, onChange: u, onError: d }) {
	let p = s(n), m = c(p.enum), h = l(p.type), g = e.useId();
	return /* @__PURE__ */ a("div", {
		className: "space-y-1",
		children: [
			/* @__PURE__ */ a("label", {
				htmlFor: g,
				className: "flex items-center gap-2 text-[13px] font-medium",
				children: [
					vt(n) || t,
					/* @__PURE__ */ i("code", {
						className: "text-xs text-[color:var(--text-muted)]",
						children: t
					}),
					o && /* @__PURE__ */ i("span", {
						className: "text-[color:var(--warning)]",
						children: "必填"
					}),
					!o && /* @__PURE__ */ i(Se, {
						"aria-label": `填写 ${t}`,
						checked: r !== void 0,
						onChange: (e) => {
							u(e.currentTarget.checked ? ht(n) : void 0), d("");
						}
					})
				]
			}),
			r !== void 0 && (m.length ? /* @__PURE__ */ i(G, {
				id: g,
				className: "w-full",
				value: JSON.stringify(r),
				onChange: (e) => u(f(e.currentTarget.value)),
				children: m.map((e, t) => /* @__PURE__ */ i("option", {
					value: JSON.stringify(e),
					children: typeof e == "string" ? e : JSON.stringify(e)
				}, t))
			}) : h === "boolean" ? /* @__PURE__ */ i(J, {
				checked: r === !0,
				onChange: u,
				children: "启用"
			}) : h === "number" || h === "integer" ? /* @__PURE__ */ i(Te, {
				id: g,
				type: "number",
				className: "w-full",
				value: typeof r == "number" ? r : "",
				min: typeof p.minimum == "number" ? p.minimum : void 0,
				max: typeof p.maximum == "number" ? p.maximum : void 0,
				step: h === "integer" ? 1 : "any",
				onChange: (e) => {
					let n = e.currentTarget.valueAsNumber;
					Number.isFinite(n) ? (u(n), d("")) : d(`${t}需要有效数字`);
				}
			}) : h === "string" ? /* @__PURE__ */ i(Te, {
				id: g,
				className: "w-full",
				value: typeof r == "string" ? r : "",
				onChange: (e) => u(e.currentTarget.value)
			}) : /* @__PURE__ */ i(yt, {
				label: `${t} JSON`,
				value: r,
				onChange: u,
				onError: d
			}, t)),
			l(p.description) && /* @__PURE__ */ i("p", {
				className: "text-xs text-[color:var(--text-muted)]",
				children: l(p.description)
			})
		]
	});
}
function xt({ state: t, controller: n }) {
	let [o, l] = e.useState(""), u = t.entries.find((e) => e.key === o), [f, p] = e.useState({}), [m, h] = e.useState(!1), [g, _] = e.useState({}), [v, y] = e.useState(!1), [b, S] = e.useState(!1), [C, w] = e.useState(!1);
	e.useEffect(() => {
		l(""), y(!1), S(!1), w(!1);
	}, [t.sessionId]);
	let T = (e) => {
		p(e), y(!1), S(!1);
	}, E = u ? [...Object.values(g).filter(Boolean), ...gt(f, u.schema)] : [], D = s(s(u?.schema).properties), O = c(s(u?.schema).required);
	function k(e) {
		let n = t.entries.find((t) => t.key === e);
		l(e), p(n ? ht(n.schema) : {}), h(n ? !_t(n.schema) : !1), _({}), y(!1), S(!1), w(!1);
	}
	return /* @__PURE__ */ a("section", {
		className: "space-y-4",
		children: [
			/* @__PURE__ */ i("h2", {
				className: "text-[15px] font-semibold",
				children: "试调用公开入口"
			}),
			/* @__PURE__ */ i("p", {
				className: "rounded-md bg-[var(--warning)]/10 p-3 text-[13px] text-[color:var(--warning)]",
				children: "调用可能间接影响设备或外部资源。每次提交都需要两项确认，取消等待不代表停止执行；未知结果不自动重试。"
			}),
			t.entries.length ? /* @__PURE__ */ a(r, { children: [/* @__PURE__ */ a("label", {
				className: "block text-[13px]",
				children: ["当前插件公开目录", /* @__PURE__ */ a(G, {
					"aria-label": "试调用入口",
					className: "mt-1 w-full",
					value: o,
					onChange: (e) => k(e.currentTarget.value),
					children: [/* @__PURE__ */ i("option", {
						value: "",
						children: "请明确选择调用入口"
					}), t.entries.map((e) => /* @__PURE__ */ a("option", {
						value: e.key,
						children: [
							e.ownerKind && (e.ownerKind === "browser" ? "前端 · " : "后端 · "),
							e.kind === "service" ? "服务" : e.kind === "operation" ? "操作" : "命令",
							" · ",
							e.id,
							e.version ? ` @ ${e.version}` : "",
							e.available ? "" : " · 当前不可用"
						]
					}, e.key))]
				})]
			}), u && /* @__PURE__ */ a("div", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ a("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [/* @__PURE__ */ i(q, { children: u.kind }), /* @__PURE__ */ a("code", {
							className: "break-all text-xs",
							children: [u.id, u.version ? ` @ ${u.version}` : ""]
						})]
					}),
					u.reason && /* @__PURE__ */ i("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: u.reason
					}),
					_t(u.schema) && /* @__PURE__ */ i(J, {
						checked: m,
						onChange: (e) => {
							h(e), _({}), y(!1), S(!1);
						},
						children: "改用完整 JSON 输入"
					}),
					!m && _t(u.schema) && x(f) ? /* @__PURE__ */ i("div", {
						className: "grid grid-cols-2 gap-3 max-[700px]:grid-cols-1",
						children: Object.entries(D).map(([e, t]) => /* @__PURE__ */ i(bt, {
							name: e,
							schema: d(t),
							value: f[e],
							required: O.includes(e),
							onChange: (t) => {
								let n = { ...f };
								t === void 0 ? delete n[e] : n[e] = t, T(n);
							},
							onError: (t) => _((n) => ({
								...n,
								[e]: t
							}))
						}, e))
					}) : /* @__PURE__ */ i(yt, {
						label: "调用输入 JSON",
						value: f,
						onChange: T,
						onError: (e) => _({ input: e })
					}, `${o}:${m}`),
					/* @__PURE__ */ i("p", {
						className: "text-xs text-[color:var(--text-muted)]",
						children: "表单依据 catalog 输入模式。复杂引用、组合条件与正则最终由原服务验证，原准入与错误保留。"
					}),
					E.length > 0 && /* @__PURE__ */ i("ul", {
						role: "alert",
						className: "list-inside list-disc text-[13px] text-[color:var(--destructive)]",
						children: E.map((e, t) => /* @__PURE__ */ i("li", { children: e }, t))
					}),
					(u.ownerKind ?? t.target?.kind) === "browser" && /* @__PURE__ */ i(J, {
						checked: C,
						onChange: (e) => {
							w(e), y(!1), S(!1);
						},
						children: "本次包含脱敏结果正文（默认仅元数据）"
					}),
					/* @__PURE__ */ i(J, {
						checked: v,
						onChange: y,
						children: "确认调用当前插件、代次和入口，参数已核对"
					}),
					/* @__PURE__ */ i(J, {
						checked: b,
						onChange: S,
						children: "允许未知副作用，可能影响设备或外部资源"
					}),
					/* @__PURE__ */ i(K, {
						primary: !0,
						disabled: !!t.busy || t.stale || !t.connected || !u.available || !v || !b || E.length > 0,
						onClick: () => {
							n.invoke(u, f, v, b, C), y(!1), S(!1);
						},
						children: "执行一次调用"
					}),
					/* @__PURE__ */ i(Y, {
						value: u.schema,
						label: "输入模式"
					})
				]
			})] }) : /* @__PURE__ */ i(X, {
				title: "当前目标没有可试调用的公开入口",
				children: "请先选择目标并刷新检查。服务器操作和服务均沿原任务执行，服务另需精确版本。"
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/report.ts
function St(e) {
	let t = e.target;
	if (!t) return [];
	let n = e.observers.find((t) => t.sessionId === e.sessionId);
	return !n || g(n.target) !== g(t) ? [t] : e.observers.filter((e) => j(e.target) === j(t)).map((e) => e.target);
}
function Ct(e) {
	let t = new Set(St(e).map(g)), n = e.observers.filter((e) => t.has(g(e.target))), r = e.activity && e.activity.target === null && n.length && e.target ? {
		...e.activity,
		target: e.target,
		nextBefore: Math.max(...n.map((e) => e.nextBefore ?? 0)) || null,
		items: e.activity.items.filter((e) => e.source && t.has(g(e.source)))
	} : e.activity, i = !!(r?.target && e.target && g(r.target) === g(e.target)), a = e.activityDetail, o = i && a && r?.items.some((e) => e.commandId === a.commandId && (!e.source || a.source && g(e.source) === g(a.source)));
	return {
		page: i ? r : null,
		detail: o ? a : null
	};
}
function wt(e) {
	let t = new Set(St(e).map(g));
	return e.events.filter((e) => e.target && t.has(g(e.target)));
}
function Tt(e, t = Date.now()) {
	let n = Ct(e);
	return d({
		format: "deviceforge-debugger-ui-v1",
		exported_at: new Date(t).toISOString(),
		target: e.target,
		session_id: e.sessionId,
		session_state: e.sessionState,
		stale: e.stale,
		last_observed_at: e.tree?.observedAt ?? null,
		evidence: e.report,
		inspection: e.inspection,
		cached_trees: e.trees.map((e) => e.raw),
		events: wt(e),
		activity: n.page,
		activity_detail: n.detail,
		activity_scope: {
			targets: St(e),
			read_only: !0,
			retained_only: n.page?.retainedOnly ?? !0,
			gap: n.page?.gap ?? null,
			next_before: n.page?.nextBefore ?? null,
			cached_only: !0,
			description: "仅当前插件选定窗口及代次已缓存的公开调用摘要与选中原回执；未追加查询，不保证完整历史或跨重启保留"
		},
		log_id: e.logId,
		limitations: [
			"仅公开服务返回的证据和本插件内存缓存",
			"过期快照不代表当前运行状态",
			"可能存在未观测、分页或截断；不是整套安装、设备或生产验收报告",
			"脱敏不能保证识别所有自由文本中的秘密，请按需分享"
		]
	});
}
var $ = (e) => e.replace(/[\\`*_{}\[\]<>|]/g, "\\$&").replace(/\r?\n/g, " ");
function Et(e, t = Date.now()) {
	let n = e.target, r = Ct(e), i = [
		"# DeviceForge 调试报告",
		"",
		`导出时间：${new Date(t).toISOString()}`,
		"",
		`目标：${$(n?.name ?? n?.pluginId ?? "未选定")}；类型：${n?.kind ?? "未知"}；代次：${$(n?.generation ?? "未知")}`,
		`实例：${$(n?.instanceId ?? "服务器目标或未提供")}`,
		`会话状态：${$(e.sessionState)}`,
		`快照：${e.stale ? "已过期，只读，不代表当前运行状态" : "最近一次公开观测"}`,
		"",
		"## 观测摘要",
		"",
		`缓存快照：${e.trees.length}；已加载节点：${e.tree?.nodes.length ?? 0}；事件缓存：${wt(e).length}。`,
		`最近日志 ID：${$(e.logId ?? "未提供")}`,
		"",
		"## 事件摘要",
		"",
		"| 序号 | 事件 | 代次 |",
		"| --- | --- | --- |"
	];
	for (let t of wt(e)) i.push(`| ${t.sequence} | ${$(t.label)} | ${$(t.target?.generation ?? "未知")} |`);
	i.push("", "## 调试调用摘要", "", "仅已缓存的公开摘要与选中回执；本次导出没有追加查询或重新执行。", "", `历史范围：${r.page?.retainedOnly ? "仅仍保留记录" : "未取得完整性证明"}；${r.page?.gap ? "存在淘汰缺口" : "未声明淘汰缺口，不代表完整历史"}。`, "", "| 调用 | 来源 | 工具 | 原回执状态 |", "| --- | --- | --- | --- |");
	for (let e of r.page?.items ?? []) i.push(`| ${$(e.commandId)} | ${(e.source ?? n)?.kind === "server" ? "后端" : "前端"} | ${$(e.tool)} | ${$(e.state)} |`);
	if (r.detail) {
		i.push("", `选中回执：${$(r.detail.commandId)}；原状态：${$(r.detail.state)}。`, "", "| 步骤 | 展示名称 | 工具 |", "| --- | --- | --- |");
		for (let e of r.detail.steps) i.push(`| ${$(e.id)} | ${$(e.label ?? e.tool)} | ${$(e.tool)} |`);
	}
	return i.push("", "## 证据范围", "", "仅公开服务和已缓存观测；可能存在未观测、分页或截断。不是完整安装、设备或生产验收报告。", "", "## 公开证据", "", "````json", JSON.stringify(Tt(e, t), null, 2).replace(/````/g, "\\u0060\\u0060\\u0060\\u0060"), "````", ""), i.join("\n");
}
function Dt(e) {
	let t = /* @__PURE__ */ new Map(), n = e.defaultView?.URL;
	function r(r, i) {
		if (!n?.createObjectURL) throw Error("当前浏览器不支持文件下载，请使用宿主报告产物入口");
		let a = n.createObjectURL(r), o = e.createElement("a");
		o.href = a, o.download = i, o.className = "hidden", e.body.append(o);
		try {
			o.click();
		} finally {
			o.remove();
		}
		t.set(a, setTimeout(() => {
			n.revokeObjectURL(a), t.delete(a);
		}, 1e3));
	}
	return {
		save: r,
		dispose() {
			for (let [e, r] of t) clearTimeout(r), n?.revokeObjectURL(e);
			t.clear();
		}
	};
}
//#endregion
//#region examples/browser-debugger/src/report-pages.ts
function Ot(e) {
	let t = s(e), n = s(s(t.report).evidence), r = [];
	for (let e of c(n.cached_trees)) {
		let t = s(e);
		for (let e of c(t.snapshots)) {
			let n = s(e), i = s(n.page);
			r.push({
				rootId: l(t.root_id),
				snapshotId: l(n.id),
				offset: u(i.offset),
				count: c(n.nodes).length
			});
		}
	}
	for (let e of c(t.ui_snapshot_pages)) {
		let t = s(e), n = s(t.tree), i = s(n.page);
		r.push({
			rootId: l(t.root_id),
			snapshotId: l(n.id),
			offset: u(i.offset),
			count: c(n.nodes).length
		});
	}
	for (let e of c(n.snapshot_manifest)) {
		let t = s(e), n = l(t.root_id);
		for (let e of c(t.snapshots)) {
			let t = s(e), i = l(t.id), a = u(t.total), o = 0;
			for (; o < a;) {
				let e = r.find((e) => e.rootId === n && e.snapshotId === i && e.offset === o && e.count > 0);
				if (!e) return {
					rootId: n,
					snapshotId: i,
					offset: o
				};
				o += e.count;
			}
		}
	}
	return null;
}
//#endregion
//#region examples/browser-debugger/src/report-view.tsx
function kt({ state: t, controller: n, context: r }) {
	let [o, u] = e.useState(!1), [d, f] = e.useState(!1), [p, m] = e.useState(""), h = e.useRef(null), g = e.useRef(null), _ = e.useRef(new AbortController());
	e.useEffect(() => {
		let e = _.current;
		return () => {
			e.abort(), g.current?.dispose();
		};
	}, []), e.useEffect(() => u(!1), [t.target?.pluginId, t.target?.generation]);
	function v(e) {
		let n = h.current?.ownerDocument;
		if (n) try {
			g.current ??= Dt(n);
			let r = e === "json" ? JSON.stringify(Tt(t), null, 2) : Et(t);
			g.current.save(new Blob([r], { type: e === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8" }), `deviceforge-debugger-${t.target?.pluginId ?? "snapshot"}-${Date.now()}.${e === "json" ? "json" : "md"}`), m("已请求浏览器下载当前公开证据，未自动采集新快照。");
		} catch (e) {
			m(e instanceof Error ? e.message : "下载失败");
		}
	}
	let y = s(s(s(t.report).artifact).metadata);
	async function b() {
		let e = l(y.id), t = h.current?.ownerDocument;
		if (r.artifacts && e && t) try {
			let n = AbortSignal.any([
				r.signal,
				_.current.signal,
				AbortSignal.timeout(15e3)
			]), i = await r.artifacts.download(e, n);
			n.throwIfAborted(), g.current ??= Dt(t), g.current.save(i.data, l(y.filename, `debugger-report-${e}.json`)), m("已通过公开产物接口请求下载。");
		} catch (e) {
			_.current.signal.aborted || m(e instanceof Error ? e.message : "报告产物下载失败");
		}
	}
	let x = s(t.installation);
	return /* @__PURE__ */ a("div", {
		ref: h,
		className: "space-y-4",
		children: [
			/* @__PURE__ */ a("section", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ i("h2", {
						className: "text-[15px] font-semibold",
						children: "调试报告"
					}),
					/* @__PURE__ */ i("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "报告汇总当前目标的公开元数据与已缓存快照，不自动采集 UI、不执行命令。断线仍可下载带过期标记的本地缓存。"
					}),
					/* @__PURE__ */ a("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [/* @__PURE__ */ i(q, {
							warning: t.stale,
							children: t.stale ? "缓存已过期" : "最近公开证据"
						}), /* @__PURE__ */ a("span", {
							className: "text-[13px]",
							children: [t.trees.length, " 个缓存快照"]
						})]
					}),
					/* @__PURE__ */ i(J, {
						checked: d,
						onChange: f,
						children: "请求宿主持久报告产物（以实际返回 artifact 为准）"
					}),
					/* @__PURE__ */ a("div", {
						className: "flex flex-wrap gap-2",
						children: [
							/* @__PURE__ */ i(K, {
								disabled: !t.sessionId || t.stale || !!t.busy,
								onClick: () => void n.report(d, "json"),
								children: "汇总公开报告"
							}),
							/* @__PURE__ */ i(K, {
								disabled: !t.target,
								onClick: () => v("json"),
								children: "下载 JSON"
							}),
							/* @__PURE__ */ i(K, {
								disabled: !t.target,
								onClick: () => v("markdown"),
								children: "下载 Markdown"
							}),
							l(y.id) && /* @__PURE__ */ i(K, {
								disabled: !r.artifacts,
								onClick: () => void b(),
								children: "下载宿主报告产物"
							})
						]
					}),
					l(y.id) && /* @__PURE__ */ a("dl", { children: [/* @__PURE__ */ i(Z, {
						label: "持久产物",
						children: /* @__PURE__ */ i("code", { children: l(y.id) })
					}), /* @__PURE__ */ i(Z, {
						label: "文件",
						children: l(y.filename, "宿主未提供文件名")
					})] }),
					Ot(t.report) && /* @__PURE__ */ a("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [/* @__PURE__ */ i("p", {
							className: "text-[13px] text-[color:var(--warning)]",
							children: "报告仍有缓存快照页尚未加载；本地下载会如实保留当前完整性。"
						}), /* @__PURE__ */ i(K, {
							disabled: t.stale || !!t.busy,
							onClick: () => void n.reportNext(),
							children: "读取报告下一页"
						})]
					}),
					t.report !== null && /* @__PURE__ */ i(Y, {
						value: t.report,
						label: "报告证据与快照清单"
					}),
					/* @__PURE__ */ i("p", {
						role: "status",
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: p
					}),
					/* @__PURE__ */ i(Q, { value: t.logId })
				]
			}),
			/* @__PURE__ */ a("section", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ i("h2", {
						className: "text-[15px] font-semibold",
						children: "安装组件与运行修订"
					}),
					/* @__PURE__ */ i("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "只读查询部署与当前运行代次。旧独立包缺少摘要时显示未知，不用文件名或版本推断运行代码已经更新。"
					}),
					/* @__PURE__ */ i(K, {
						disabled: !!t.busy,
						onClick: () => void n.installation(),
						children: "查询安装与修订"
					}),
					t.installation !== null && /* @__PURE__ */ a("div", {
						className: "space-y-3",
						children: [
							c(x.installations).map((e, t) => {
								let n = s(e);
								return /* @__PURE__ */ a("article", {
									className: "rounded-md border border-[var(--hairline)] p-3",
									children: [
										/* @__PURE__ */ a("h3", {
											className: "break-all text-sm font-medium",
											children: [
												l(n.name, "未命名插件"),
												" · ",
												l(n.version)
											]
										}),
										/* @__PURE__ */ a("p", {
											className: "my-2 break-all text-xs text-[color:var(--text-muted)]",
											children: [
												"安装修订 ",
												l(n.revision, "未知"),
												" · ",
												l(n.status)
											]
										}),
										c(n.components).map((e, t) => {
											let n = s(e);
											return /* @__PURE__ */ a("div", {
												className: "flex flex-wrap items-center gap-2 border-t border-[var(--hairline)] py-2 text-[13px]",
												children: [
													/* @__PURE__ */ i("code", {
														className: "break-all",
														children: l(n.id)
													}),
													/* @__PURE__ */ i(q, { children: l(n.kind) }),
													/* @__PURE__ */ i(q, {
														warning: n.build_state !== "current",
														children: n.build_state === "current" ? "运行修订已核对" : n.build_state === "refresh_required" ? "需更新运行实例" : "尚未观测构建"
													}),
													/* @__PURE__ */ a("span", {
														className: "break-all text-xs text-[color:var(--text-muted)]",
														children: [
															"运行代次 ",
															l(n.running_generation, "未知"),
															" · 运行修订 ",
															l(n.running_revision, "未知")
														]
													})
												]
											}, t);
										})
									]
								}, t);
							}),
							c(x.standalone).map((e, t) => {
								let n = s(e);
								return /* @__PURE__ */ a("article", {
									className: "space-y-1 rounded-md border border-[var(--hairline)] p-3 text-[13px]",
									children: [/* @__PURE__ */ a("p", {
										className: "break-all font-medium",
										children: [
											l(n.id),
											" · ",
											l(n.kind),
											" · ",
											l(n.version)
										]
									}), /* @__PURE__ */ a("p", {
										className: "text-[color:var(--text-muted)]",
										children: [
											"部署摘要：",
											l(n.digest, "未知"),
											" · ",
											l(n.digest_status, "宿主未观测")
										]
									})]
								}, t);
							}),
							!c(x.installations).length && !c(x.standalone).length && /* @__PURE__ */ i(X, { title: "未查询到已安装组件" }),
							/* @__PURE__ */ i("p", {
								className: "text-[13px] text-[color:var(--text-muted)]",
								children: l(x.note)
							}),
							/* @__PURE__ */ i(Y, {
								value: x.running,
								label: "当前运行代次清单"
							})
						]
					})
				]
			}),
			/* @__PURE__ */ a("section", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ i("h2", {
						className: "text-[15px] font-semibold",
						children: "重载当前运行实例"
					}),
					/* @__PURE__ */ i("p", {
						className: "text-[13px] text-[color:var(--warning)]",
						children: "重载当前浏览器插件运行实例会卸载其界面与资源。取消等待可能留下未确认结果，请先查询，不自动重复重载。"
					}),
					/* @__PURE__ */ a("p", {
						className: "break-all text-[13px]",
						children: [
							"选定：",
							t.target?.kind === "server" ? "后端" : "前端",
							" · ",
							/* @__PURE__ */ i("code", { children: t.target ? M(t.target) : "未选择" }),
							" · 代次 ",
							/* @__PURE__ */ i("code", { children: t.target?.generation ?? "未知" })
						]
					}),
					/* @__PURE__ */ i(J, {
						checked: o,
						onChange: u,
						children: "确认只重载上述插件和代次，随后核对新代次"
					}),
					/* @__PURE__ */ i(K, {
						disabled: !t.sessionId || t.stale || !!t.busy || !o,
						onClick: () => {
							n.reload(o), u(!1);
						},
						children: "重载此插件一次"
					})
				]
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/activity-presentation.ts
var At = {
	inspect: "检查插件",
	data_catalog: "查看数据目录",
	data_read: "读取数据",
	data_write: "修改数据",
	ui_tree: "读取界面",
	ui_query: "查找界面元素",
	ui_assert: "检查页面结果",
	ui_action: "操作界面",
	invoke: "调用公开能力",
	reload: "重载插件",
	report: "汇总报告",
	automation_run: "自动调试计划"
}, jt = (e) => At[e] ?? "调试调用";
function Mt(e, t) {
	let n = t?.commandId === e.commandId ? t : e, r = e.steps.find((t) => t.tool === e.tool), i = e.tool === "automation_run" ? jt(e.tool) : r?.label || jt(e.tool), a = e.tool === "automation_run" ? `${e.steps.length} 个步骤` : r?.id || jt(e.tool), o = "调用已返回", c = "neutral";
	if (n.state === "queued" || n.state === "delivered" ? o = "等待回执" : n.state === "failed" ? (o = "调用失败", c = "error") : n.state === "succeeded" ? e.tool === "invoke" ? o = "已提交" : e.tool === "ui_action" ? (o = "已派发", c = "warning") : e.tool === "data_read" && (o = "已读取") : (o = "结果未确认", c = "warning"), t?.commandId === e.commandId) {
		let e = s(t.response), n = t.tool === "invoke" && t.state === "succeeded" ? Nt(e) : null;
		if (n) o = n.status, c = n.tone;
		else if (t.state === "succeeded" && t.tool === "ui_assert") {
			let e = Ft(d(t))[0];
			e && (o = e.status, c = e.tone);
		} else t.state === "succeeded" && t.tool === "data_write" && (o = typeof e.revision == "string" && Object.hasOwn(e, "value") ? "已保存" : "保存待核对");
	}
	return {
		label: i,
		subtitle: a,
		status: o,
		tone: c
	};
}
function Nt(e) {
	let t = l(e.job_id);
	if (e.result_in_original_job !== !0 || !t) return null;
	let n = s(e.job), r = l(n.id) === t, i = r && l(n.log_id) || null;
	return e.job_state_unavailable ? {
		status: "任务状态未确认",
		tone: "warning",
		logId: i,
		detail: `原任务 ${t} 的本次状态查询未确认；保留提交记录，不自动重新执行。`
	} : r ? {
		...{
			queued: {
				status: "任务排队中",
				tone: "neutral"
			},
			running: {
				status: "任务执行中",
				tone: "neutral"
			},
			succeeded: {
				status: "任务已成功",
				tone: "success"
			},
			failed: {
				status: "任务执行失败",
				tone: "error"
			},
			cancelled: {
				status: "任务已取消",
				tone: "warning"
			}
		}[l(n.status)] ?? {
			status: "任务状态未确认",
			tone: "warning"
		},
		logId: i,
		detail: `原任务 ${t} 的最后观测状态；完整业务结果仍由原任务入口提供，不代表额外页面检查通过。`
	} : {
		status: "任务已提交，结果待查询",
		tone: "neutral",
		logId: null,
		detail: `调用已关联原任务 ${t}，尚未取得匹配的任务状态。提交受理不代表业务完成。`
	};
}
function Pt(e, t = !1) {
	let n = s(e), r = s(n.result), i = s(n.error ?? r.error), a = l(n.tool), o = l(n.status), c = "调用完成", u = "neutral", f = l(r.reason) || l(i.message) || (o === "failed" ? l(r.message) : ""), p = a === "invoke" ? Nt(r) : null;
	return t ? (c = "等待最终回执", f = "整段计划仍在执行，暂未取得此步骤的最终结果。") : o === "skipped" ? c = "未执行" : /indeterminate|unconfirmed|cancelled/.test(o) ? (c = "结果未确认", u = "warning") : o === "failed" ? (c = "执行失败", u = "error") : o === "succeeded" ? a === "ui_assert" ? r.status === "passed" ? (c = "页面检查通过", u = "success") : r.status === "failed" ? (c = "页面检查未通过", u = "error") : (c = "无法判定", u = "warning") : a === "data_read" ? c = "已读取" : a === "data_write" ? c = typeof r.revision == "string" && Object.hasOwn(r, "value") ? "已保存并回读" : "保存结果待核对" : p ? (c = p.status, u = p.tone, f = p.detail) : (a === "ui_action" || a === "invoke") && (c = "已派发，业务结果未确认", f ||= "调用回执不代表业务操作完成，请通过明确检查核对实际状态。") : (c = "结果未知", u = "warning"), {
		id: l(n.id),
		label: l(n.label) || jt(a),
		tool: a,
		status: c,
		tone: u,
		result: d(n.result ?? null),
		detail: f,
		logId: p?.logId || l(n.log_id) || l(r.logId) || l(r.log_id) || l(i.log_id) || null
	};
}
function Ft(e) {
	let t = s(e), n = s(t.response), r = t.state === "queued" || t.state === "delivered";
	if (t.tool === "automation_run") {
		let e = c(n.steps);
		return (e.length ? e : c(t.steps)).map((e) => Pt(d(e), r));
	}
	if (!l(t.commandId)) return [];
	let i = c(t.steps).map(s).find((e) => e.tool === t.tool);
	return [Pt({
		id: l(t.commandId),
		tool: l(t.tool),
		label: l(i?.label),
		status: t.state === "succeeded" ? "succeeded" : t.state === "failed" ? "failed" : "indeterminate",
		result: d(t.response ?? null)
	}, r)];
}
//#endregion
//#region examples/browser-debugger/src/activity-details.tsx
var It = {
	neutral: "text-[color:var(--text-muted)]",
	success: "text-[color:var(--success)]",
	warning: "text-[color:var(--warning)]",
	error: "text-[color:var(--destructive)]"
};
function Lt({ item: t, state: n, controller: o, compact: c, onData: u, onDetails: f, onLogs: p }) {
	let m = t.source ?? n.target, h = m && n.target && j(m) === j(n.target), _ = m && n.observers.find((e) => g(e.target) === g(m)), [v, y] = e.useState(""), b = n.activityDetail?.commandId === t.commandId ? n.activityDetail : null, x = Mt(t, b), S = b?.state === "queued" || b?.state === "delivered", C = b ? Ft(d(b)) : [], w = C.find((e) => e.id === v) ?? C.find((e) => e.tone === "error") ?? C.at(-1), T = s(b?.response), E = T.result_in_original_job === !0 ? l(T.job_id) : "", D = n.activityDetailState === "loading" && !b, O = n.activityDetailState === "failed" && !b, k = !!_ || n.connected && !n.stale, A = !!_?.issue || (h ? n.stale : !_), N = !(!b || !/unconfirmed/.test(b.state) && T.status !== "indeterminate" && T.status !== "cancelled");
	return /* @__PURE__ */ a("section", {
		"aria-label": "当前调用详情",
		"aria-busy": D,
		className: `min-w-0 ${c ? "px-4 pb-4 pt-1" : "space-y-5 px-6 pb-6"}`,
		children: [
			!c && /* @__PURE__ */ a(r, { children: [
				/* @__PURE__ */ a("div", {
					className: "flex flex-wrap items-center gap-3 break-all text-xs text-[color:var(--text-muted)]",
					children: [
						"#",
						t.sequence,
						m && /* @__PURE__ */ a(r, { children: [/* @__PURE__ */ i(nt, { kind: m.kind }), M(m)] })
					]
				}),
				/* @__PURE__ */ a("div", {
					className: "flex flex-wrap items-start gap-3",
					children: [/* @__PURE__ */ i("h3", {
						className: "mr-auto min-w-0 break-words text-xl font-semibold text-[color:var(--foreground)]",
						children: x.label
					}), /* @__PURE__ */ a(Le, {
						tone: x.tone,
						children: [A ? "最后观测 · " : "", x.status]
					})]
				}),
				x.subtitle && /* @__PURE__ */ i("p", {
					className: "break-all font-mono text-xs leading-relaxed text-[color:var(--text-muted)]",
					children: x.subtitle
				})
			] }),
			!h && _ && /* @__PURE__ */ i(K, {
				soft: !0,
				disabled: !!n.busy,
				onClick: () => void o.activatePlugin(j(_.target)),
				children: "将此插件设为操作插件"
			}),
			D ? /* @__PURE__ */ i("div", {
				role: "status",
				className: "rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]",
				children: "正在读取这条调用"
			}) : O ? /* @__PURE__ */ a("div", {
				className: "space-y-3 rounded-lg bg-[var(--destructive)]/5 p-5 text-sm text-[color:var(--destructive)]",
				children: [/* @__PURE__ */ i("p", { children: "这条调用的详情暂未读取。" }), /* @__PURE__ */ i(K, {
					disabled: !k,
					onClick: () => void o.selectActivity(t.commandId),
					children: "重新读取调用"
				})]
			}) : b ? /* @__PURE__ */ a(r, { children: [
				b.tool === "automation_run" && /* @__PURE__ */ i("div", {
					className: `${c ? "mb-3" : "mb-4"} space-y-1`,
					"aria-label": "当前计划步骤",
					children: S ? /* @__PURE__ */ i("p", {
						className: "rounded-lg bg-[var(--muted)] px-4 py-4 text-sm text-[color:var(--text-muted)]",
						children: "计划执行中，等待最终回执。"
					}) : C.map((e, t) => /* @__PURE__ */ a(W, {
						variant: "row",
						"aria-pressed": w?.id === e.id,
						onClick: () => y(e.id),
						className: `${w?.id === e.id ? "border-[var(--hairline-strong)] bg-[var(--studio-selected)]" : "border-[var(--hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]"} ${c ? "min-h-8 px-2 py-1.5 text-xs" : "min-h-12 px-4 py-3 text-[13px]"} flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border text-left`,
						children: [
							/* @__PURE__ */ i("span", {
								className: "font-mono text-xs text-[color:var(--text-faint)]",
								children: String(t + 1).padStart(2, "0")
							}),
							/* @__PURE__ */ i("span", {
								className: "mr-auto min-w-0 break-words font-medium",
								children: e.label
							}),
							/* @__PURE__ */ i("span", {
								className: `shrink-0 text-xs ${It[e.tone]}`,
								children: e.status
							})
						]
					}, e.id || t))
				}),
				!S && /* @__PURE__ */ a("div", {
					className: `${c ? "space-y-2 p-3" : "space-y-4 p-5"} rounded-lg ${w?.tone === "error" || x.tone === "error" ? "bg-[var(--destructive)]/5" : "bg-[var(--muted)]"}`,
					children: [
						/* @__PURE__ */ i("h4", {
							className: `${c ? "text-[13px]" : "text-base"} font-semibold ${It[w?.tone ?? "neutral"]}`,
							children: A ? "最后观测内容" : w?.status ?? "调用已返回"
						}),
						/* @__PURE__ */ i("p", {
							className: `break-words ${c ? "text-xs" : "text-[13px]"} leading-relaxed text-[color:var(--text-muted)]`,
							children: A ? "当前状态尚未确认。重新连接只恢复观察，不会自动重放先前动作。" : w?.detail || (x.tone === "error" ? "本次调用失败，可展开公开回执查看原因。" : E ? "完整业务结果仍以原任务为准。" : "已收到调用回执，可展开公开证据核对结果。")
						}),
						E && /* @__PURE__ */ a("div", {
							className: "space-y-2 text-xs text-[color:var(--text-muted)]",
							children: [/* @__PURE__ */ i("span", { children: "原任务" }), /* @__PURE__ */ i("div", { children: /* @__PURE__ */ i(Q, {
								value: E,
								label: "复制 Job ID"
							}) })]
						}),
						w?.logId && /* @__PURE__ */ a("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [p && /* @__PURE__ */ i(K, {
								disabled: !!n.busy,
								onClick: () => p(w.logId),
								children: "查看关联日志"
							}), /* @__PURE__ */ i(Q, { value: w.logId })]
						})
					]
				}),
				/* @__PURE__ */ a("div", {
					className: "flex flex-wrap items-center gap-3 py-2 text-xs text-[color:var(--text-muted)]",
					children: ["命令 ID ", /* @__PURE__ */ i(Q, {
						value: t.commandId,
						label: "复制命令 ID"
					})]
				}),
				!S && /* @__PURE__ */ i(r, { children: /* @__PURE__ */ a("details", {
					className: "min-w-0 text-xs text-[color:var(--text-muted)]",
					children: [/* @__PURE__ */ i("summary", {
						className: "cursor-pointer font-medium text-[color:var(--studio-action-ink)]",
						children: "公开回执"
					}), /* @__PURE__ */ a("div", {
						className: "mt-3 space-y-3",
						children: [/* @__PURE__ */ i("pre", {
							className: "max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--hairline)] bg-[var(--surface-card)] p-3 text-xs text-[color:var(--foreground)]",
							children: JSON.stringify(w?.result ?? T, null, 2)
						}), /* @__PURE__ */ a("div", {
							className: "flex flex-wrap gap-2",
							children: [
								N && /* @__PURE__ */ i(K, {
									disabled: !k,
									onClick: () => void o.selectActivity(t.commandId),
									children: "查询原命令结果"
								}),
								h && m?.kind === "browser" && /* @__PURE__ */ i(K, {
									disabled: !k,
									onClick: u,
									children: "查看当前数据"
								}),
								h && /* @__PURE__ */ i(K, {
									onClick: f,
									children: "技术详情"
								})
							]
						})]
					})]
				}) }),
				S && b.tool !== "automation_run" && /* @__PURE__ */ i("p", {
					role: "status",
					className: "rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]",
					children: "调用已派发，等待最终回执。"
				})
			] }) : /* @__PURE__ */ i("p", {
				className: "rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]",
				children: "尚未取得这条调用的详情。"
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/activity-view.tsx
function Rt({ state: t, controller: n, narrow: r, onData: o, onInspect: s, onDetails: c, onTargets: l, onLogs: u }) {
	let d = e.useRef(null), f = e.useRef(/* @__PURE__ */ new Map()), p = e.useRef(null), [m, h] = e.useState(null), g = t.activitySelectedId, [_, v] = e.useState(""), [y, b] = e.useState(""), [x, S] = e.useState(""), C = t.activity?.items ?? [], w = y.trim().toLowerCase(), T = e.useMemo(() => C.filter((e) => {
		let n = e.source ?? t.target, r = e.state === "queued" || e.state === "delivered";
		if (x === "pending" && !r || x === "returned" && e.state !== "succeeded" || x === "failed" && e.state !== "failed" || x === "issues" && (r || e.state === "succeeded")) return !1;
		if (!w) return !0;
		let i = Mt(e);
		return [
			n?.pluginId,
			n?.name,
			e.tool,
			e.commandId,
			"#" + e.sequence,
			i.label,
			i.subtitle,
			...e.steps.flatMap((e) => [e.id, e.label])
		].some((e) => e?.toLowerCase().includes(w));
	}), [
		C,
		t.target,
		w,
		x
	]), E = e.useMemo(() => T.filter((e) => !_ || (e.source ?? t.target)?.kind === _), [
		T,
		_,
		t.target
	]), D = E.find((e) => e.commandId === g);
	function O() {
		v(""), b(""), S("");
	}
	let k = t.observers.filter((e) => e.issue), A = k.map((e) => /* @__PURE__ */ a("p", {
		role: "status",
		className: "break-all px-4 py-1 text-xs text-[color:var(--warning)]",
		children: [
			M(e.target),
			" · ",
			e.target.kind === "server" ? "后端" : "前端",
			" · ",
			e.issue
		]
	}, e.sessionId)), j = t.busy === "读取调试调用" || t.busy === "读取调试调用结果", N = !!t.busy && !j, P = t.connected && !t.stale;
	function F() {
		let e = d.current;
		if (!e) return;
		let t = e.getBoundingClientRect(), n = E.find((e) => {
			let n = f.current.get(e.commandId)?.getBoundingClientRect();
			return n && n.bottom > t.top;
		}), r = n && f.current.get(n.commandId);
		p.current = n && r ? {
			commandId: n.commandId,
			offset: r.getBoundingClientRect().top - t.top,
			selection: g
		} : null;
	}
	return e.useLayoutEffect(() => {
		let e = d.current;
		if (!e) return;
		let n = p.current;
		if (t.activityFollowing) e.scrollTop = 0;
		else if (n && n.selection === g) {
			let t = f.current.get(n.commandId);
			t && (e.scrollTop += t.getBoundingClientRect().top - e.getBoundingClientRect().top - n.offset);
		} else if (g) {
			let t = f.current.get(g), n = e.getBoundingClientRect();
			if (t) {
				let r = t.getBoundingClientRect();
				(r.top < n.top || r.top > n.bottom) && (e.scrollTop += r.top - n.top);
			}
		}
		F();
	}, [
		E,
		g,
		t.activityFollowing,
		r
	]), e.useEffect(() => h(null), [g, t.target]), t.target ? C.length ? /* @__PURE__ */ a("div", {
		className: `${r ? "flex flex-col" : "grid grid-cols-[minmax(448px,39%)_minmax(0,1fr)]"} min-h-0 flex-1 overflow-hidden`,
		children: [/* @__PURE__ */ a("section", {
			"aria-label": "调试调用记录",
			className: `${r ? "" : "border-r border-[var(--hairline)]"} flex min-h-0 min-w-0 flex-1 flex-col`,
			children: [/* @__PURE__ */ a("header", {
				className: "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-3.5 px-5 py-3.5",
				children: [
					/* @__PURE__ */ i("h2", {
						className: "text-base font-semibold",
						children: "调用记录"
					}),
					/* @__PURE__ */ a("span", {
						className: "mr-auto text-[11px] text-[color:var(--text-faint)]",
						children: [
							E.length,
							E.length !== C.length && " / " + C.length,
							" 条"
						]
					}),
					/* @__PURE__ */ i(W, {
						disabled: N || !P,
						"aria-pressed": t.activityFollowing,
						onClick: () => {
							h(null), O(), n.followLatestActivity();
						},
						className: `${t.activityNewCount ? "bg-[var(--warning)]/10 text-[color:var(--warning)]" : "bg-[var(--studio-action-soft)] text-[color:var(--studio-action-ink)]"} min-h-8 rounded-md px-2 py-1 text-[11px] disabled:opacity-50`,
						children: t.activityNewCount ? `${t.activityNewCount} 条新记录 · 跟随最新` : "跟随最新"
					}),
					/* @__PURE__ */ a(W, {
						disabled: !!t.busy || !P,
						onClick: () => void n.refreshActivity(),
						className: "inline-flex min-h-8 items-center gap-2 text-xs text-[color:var(--text-muted)] disabled:opacity-50",
						children: [/* @__PURE__ */ i(U, { name: "refresh" }), "刷新"]
					}),
					/* @__PURE__ */ a("div", {
						className: "flex w-full items-center gap-3.5",
						children: [/* @__PURE__ */ i(He, {
							"aria-label": "搜索调用记录",
							className: "flex-1",
							placeholder: "搜索插件、动作、命令 ID",
							value: y,
							onChange: (e) => b(e.currentTarget.value)
						}), /* @__PURE__ */ a(G, {
							"aria-label": "调用状态",
							value: x,
							className: "w-[136px] max-w-[45%] shrink-0",
							onChange: (e) => S(e.currentTarget.value),
							children: [
								/* @__PURE__ */ i("option", {
									value: "",
									children: "全部状态"
								}),
								/* @__PURE__ */ i("option", {
									value: "issues",
									children: "异常或未确认"
								}),
								/* @__PURE__ */ i("option", {
									value: "failed",
									children: "调用失败"
								}),
								/* @__PURE__ */ i("option", {
									value: "pending",
									children: "等待回执"
								}),
								/* @__PURE__ */ i("option", {
									value: "returned",
									children: "已返回"
								})
							]
						})]
					}),
					/* @__PURE__ */ i(rt, {
						roomy: !0,
						sources: T.map((e) => (e.source ?? t.target)?.kind),
						value: _,
						onChange: v
					})
				]
			}), /* @__PURE__ */ a("div", {
				ref: d,
				onScroll: F,
				className: "min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--hairline)] pb-4 [overflow-anchor:none]",
				children: [
					A,
					!E.length && /* @__PURE__ */ i(X, {
						title: "已加载记录中没有匹配项",
						children: /* @__PURE__ */ i(K, {
							onClick: O,
							children: "清除筛选"
						})
					}),
					/* @__PURE__ */ i("ol", {
						className: r ? "space-y-2" : "",
						children: E.map((e) => {
							let s = e.source ?? t.target, l = e.commandId === g, d = l && m !== e.commandId, p = Mt(e, l ? t.activityDetail : null);
							return /* @__PURE__ */ a("li", {
								"data-activity-command": e.commandId,
								ref: (t) => {
									t ? f.current.set(e.commandId, t) : f.current.delete(e.commandId);
								},
								className: `${r ? `overflow-hidden rounded-lg border ${l ? "border-[var(--hairline-strong)]" : "border-[var(--hairline)]"}` : ""}`,
								children: [/* @__PURE__ */ a(W, {
									variant: "row",
									"aria-label": `查看第 ${e.sequence} 条调用：${s?.kind === "server" ? "后端" : "前端"} ${p.label} · ${s ? M(s) : ""}`,
									"aria-pressed": l,
									"aria-expanded": r ? d : void 0,
									disabled: N,
									onClick: () => {
										r && l && !t.activityFollowing ? h(d ? e.commandId : null) : (h(null), n.selectActivity(e.commandId));
									},
									className: `${l ? "bg-[var(--studio-selected)]" : ""} flex min-h-[65px] items-center gap-2 pl-2 pr-4`,
									children: [
										/* @__PURE__ */ i(Oe, {
											value: e.sequence,
											selected: l
										}),
										/* @__PURE__ */ a("span", {
											className: "min-w-0 flex-1 py-2",
											children: [/* @__PURE__ */ a("span", {
												className: "flex items-start gap-2.5",
												children: [s && /* @__PURE__ */ i(nt, { kind: s.kind }), /* @__PURE__ */ i("span", {
													className: "min-w-0 break-words text-sm font-semibold leading-5",
													children: p.label
												})]
											}), s && /* @__PURE__ */ i("span", {
												className: "mt-1 block truncate text-xs text-[color:var(--text-muted)]",
												title: M(s),
												children: M(s)
											})]
										}),
										/* @__PURE__ */ a("span", {
											className: `mt-0.5 inline-flex max-w-24 shrink-0 items-center gap-1 text-right text-[11px] leading-relaxed ${It[p.tone]}`,
											children: [p.tone === "error" ? /* @__PURE__ */ i(U, { name: "error" }) : ["queued", "delivered"].includes(e.state) && /* @__PURE__ */ i(U, { name: "pending" }), p.status]
										})
									]
								}), r && d && /* @__PURE__ */ i(Lt, {
									item: e,
									state: t,
									controller: n,
									compact: !0,
									onData: o,
									onDetails: c,
									onLogs: u
								}, e.commandId)]
							}, e.commandId);
						})
					}),
					t.activity?.nextBefore != null && /* @__PURE__ */ i(W, {
						disabled: !!t.busy || !P,
						onClick: () => void n.refreshActivity(t.activity?.nextBefore ?? void 0),
						className: "mt-4 min-h-9 w-full rounded-md border border-[var(--hairline)] px-3 py-2 text-xs text-[color:var(--studio-action-ink)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2! disabled:opacity-50",
						children: "加载更早记录"
					}),
					t.activity?.gap && /* @__PURE__ */ i("p", {
						className: "mt-3 text-[11px] leading-relaxed text-[color:var(--warning)]",
						children: "记录存在保留缺口，仅显示当前仍留存的调用。"
					})
				]
			})]
		}), !r && /* @__PURE__ */ i("div", {
			className: "min-h-0 min-w-0 overflow-y-auto overscroll-contain pt-5",
			children: D ? /* @__PURE__ */ i(Lt, {
				item: D,
				state: t,
				controller: n,
				compact: !1,
				onData: o,
				onDetails: c,
				onLogs: u
			}, D.commandId) : /* @__PURE__ */ i("p", {
				className: "px-6 text-sm text-[color:var(--text-muted)]",
				children: E.length ? "选择左侧记录查看结果。" : "调整筛选条件后查看记录。"
			})
		})]
	}) : /* @__PURE__ */ a("div", {
		className: "flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-6",
		children: [
			/* @__PURE__ */ a("div", {
				className: "flex flex-wrap items-center gap-3",
				children: [/* @__PURE__ */ i("h2", {
					className: "mr-auto text-[15px] font-semibold",
					children: "调用记录"
				}), /* @__PURE__ */ i(K, {
					icon: /* @__PURE__ */ i(U, { name: "refresh" }),
					disabled: !!t.busy || !P,
					onClick: () => void n.refreshActivity(),
					children: "刷新记录"
				})]
			}),
			A,
			/* @__PURE__ */ a("div", {
				className: "flex min-h-64 flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--muted)] p-6 text-center",
				children: [
					/* @__PURE__ */ i(ke, {}),
					/* @__PURE__ */ i("h3", {
						className: "text-lg font-semibold",
						children: "等待第一条调试调用"
					}),
					/* @__PURE__ */ i("p", {
						className: "max-w-xl text-sm leading-relaxed text-[color:var(--text-muted)]",
						children: k.length ? "请检查上方的连接提示，也可以使用顶部工具。" : "从上方选择工具开始调试，或等待 Agent 调用。"
					}),
					t.target.kind === "browser" && /* @__PURE__ */ a("div", {
						className: "flex flex-wrap justify-center gap-3",
						children: [/* @__PURE__ */ i(K, {
							primary: !0,
							disabled: !P,
							onClick: s,
							children: "在页面上选择"
						}), /* @__PURE__ */ i(K, {
							onClick: o,
							children: "查看数据"
						})]
					})
				]
			})
		]
	}) : /* @__PURE__ */ a(X, {
		title: "先选择要调试的插件",
		children: [/* @__PURE__ */ i("p", { children: "选择插件 → 让 Agent 调用调试工具 → 在这里查看过程与结果。" }), /* @__PURE__ */ i("div", {
			className: "mt-4",
			children: /* @__PURE__ */ i(K, {
				primary: !0,
				onClick: l,
				children: "选择插件"
			})
		})]
	});
}
//#endregion
//#region examples/browser-debugger/src/details-view.tsx
function zt({ state: e, controller: t, context: n, onInvoke: r, onResize: o }) {
	let s = e.activityDetail?.source, c = !s || e.target && j(s) === j(e.target) ? e.activityDetail : null;
	return /* @__PURE__ */ a("div", {
		className: "space-y-4",
		children: [
			/* @__PURE__ */ i("p", {
				className: "text-sm text-[color:var(--text-muted)]",
				children: "按需展开完整身份、能力和证据。查看历史不会重新执行原操作。"
			}),
			/* @__PURE__ */ a("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ i("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "目标身份与公开登记"
				}), /* @__PURE__ */ a("div", {
					className: "mt-3 space-y-3",
					children: [
						/* @__PURE__ */ a("dl", { children: [
							/* @__PURE__ */ i(Z, {
								label: "插件",
								children: /* @__PURE__ */ i("code", { children: e.target ? M(e.target) : "未选择" })
							}),
							/* @__PURE__ */ i(Z, {
								label: "浏览器实例",
								children: /* @__PURE__ */ i("code", { children: e.target?.instanceId ?? "服务器目标" })
							}),
							/* @__PURE__ */ a(Z, {
								label: "代次",
								children: [/* @__PURE__ */ i("code", { children: e.target?.generation ?? "未提供" }), e.stale ? "（已过期）" : ""]
							}),
							/* @__PURE__ */ a(Z, {
								label: "观察会话",
								children: [
									/* @__PURE__ */ i("code", { children: e.sessionId ?? "未打开" }),
									" · ",
									e.sessionState
								]
							})
						] }),
						/* @__PURE__ */ i(K, {
							disabled: !e.sessionId || e.stale || !!e.busy,
							onClick: () => void t.refreshInspection(),
							children: "刷新公开登记"
						}),
						/* @__PURE__ */ i(Q, { value: e.logId }),
						/* @__PURE__ */ i(Y, {
							value: e.inspection,
							label: "登记资源、能力与历史清理告警"
						}),
						!e.sessionCleanupSupported && /* @__PURE__ */ i("p", {
							className: "rounded-lg bg-[var(--warning)]/10 p-3 text-[13px] text-[color:var(--warning)]",
							children: "此宿主缺少会话生命周期登记，请先关闭观察会话再停用调试器。"
						})
					]
				})]
			}),
			/* @__PURE__ */ a("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ i("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "公开能力、槽位与路由"
				}), /* @__PURE__ */ a("div", {
					className: "mt-4 space-y-4",
					children: [/* @__PURE__ */ i(K, {
						disabled: !e.sessionId || e.stale,
						onClick: r,
						children: "调用公开能力"
					}), /* @__PURE__ */ i(pt, {
						state: e,
						controller: t
					})]
				})]
			}),
			/* @__PURE__ */ a("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ i("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "报告、安装修订与插件操作"
				}), /* @__PURE__ */ i("div", {
					className: "mt-4",
					children: /* @__PURE__ */ i(kt, {
						state: e,
						controller: t,
						context: n
					}, e.sessionId)
				})]
			}),
			/* @__PURE__ */ a("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ i("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "本次调用完整证据"
				}), /* @__PURE__ */ a("div", {
					className: "mt-3",
					children: [/* @__PURE__ */ i(Y, {
						value: c,
						label: "调用与最终回执"
					}), /* @__PURE__ */ i(Y, {
						value: e.result,
						label: "最近手动操作结果"
					})]
				})]
			}),
			/* @__PURE__ */ a("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ i("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "面板设置"
				}), /* @__PURE__ */ a("div", {
					className: "mt-3 space-y-2",
					children: [/* @__PURE__ */ i("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "拖动标题栏移动浮窗，拖动右下角改变尺寸。Alt + 方向键移动悬浮球。"
					}), /* @__PURE__ */ i(K, {
						onClick: o,
						children: "使用键盘调整尺寸"
					})]
				})]
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/data-view.tsx
function Bt({ state: t, controller: n, narrow: r }) {
	let [o, l] = e.useState(""), [u, p] = e.useState(""), [m, h] = e.useState(null), [g, _] = e.useState(!1), [v, y] = e.useState({}), [b, S] = e.useState("null"), [C, w] = e.useState(""), T = e.useRef(!0);
	e.useEffect(() => (T.current = !0, () => {
		T.current = !1;
	}), []);
	let E = t.dataSnapshot?.sourceId === o ? t.dataSnapshot : null, D = t.dataSources.find((e) => e.id === o), O = g && E && E.revision !== u, k = t.stale || !t.connected || !!t.busy;
	e.useEffect(() => {
		l(""), w(""), p(""), _(!1), h(null), y({});
	}, [t.sessionId]), e.useEffect(() => {
		E && !g && (h(E.value), S(JSON.stringify(E.value, null, 2)), p(E.revision), y({}));
	}, [E, g]);
	function A(e) {
		g ? w(e) : j(e);
	}
	function j(e) {
		w(""), l(e), _(!1), h(null), p(""), y({}), n.readDataSource(e);
	}
	function M(e) {
		h(e), S(JSON.stringify(e, null, 2)), _(!0);
	}
	async function N() {
		if (!D || !u || !E || O) return;
		let e = t.sessionId;
		await n.writeDataSource(D.id, u, m, !0);
		let r = n.snapshot();
		T.current && r.sessionId === e && !r.error && !r.dataConflict && r.dataSnapshot?.sourceId === o && r.dataSnapshot.revision !== u && (_(!1), p(r.dataSnapshot.revision), h(r.dataSnapshot.value), S(JSON.stringify(r.dataSnapshot.value, null, 2)));
	}
	if (t.target?.kind === "server") return /* @__PURE__ */ i(X, {
		title: "该插件没有可查看的页面数据",
		children: "可在「调用能力」中查看插件公开的服务和操作。"
	});
	let P = D && E ? [...Object.values(v).filter(Boolean), ...D.schemaComplete ? gt(m, D.schema) : []] : [], F = D?.applyPolicy === "next_invocation" ? "下次调用生效" : D?.applyPolicy === "reload" ? "重载后生效" : D?.applyPolicy === "immediate" ? "按插件声明立即生效" : "生效方式未提供，请核对插件";
	return /* @__PURE__ */ a("div", {
		className: `grid gap-6 ${r ? "grid-cols-1" : "grid-cols-[224px_minmax(0,1fr)]"}`,
		children: [/* @__PURE__ */ a("aside", {
			className: "space-y-4",
			children: [
				/* @__PURE__ */ a("div", {
					className: "flex flex-wrap items-center gap-2",
					children: [/* @__PURE__ */ i("h2", {
						className: "mr-auto text-sm font-semibold",
						children: "插件公开的数据"
					}), /* @__PURE__ */ i(K, {
						disabled: k,
						onClick: () => void n.refreshDataSources(),
						children: "刷新"
					})]
				}),
				t.dataSources.length ? /* @__PURE__ */ i("div", {
					className: "space-y-2",
					children: t.dataSources.map((e) => /* @__PURE__ */ a(W, {
						variant: "row",
						disabled: k,
						"aria-pressed": e.id === o,
						onClick: () => A(e.id),
						className: `${e.id === o ? "bg-[var(--studio-selected)]" : "bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]"} min-h-24 w-full rounded-xl p-4 text-left text-[color:var(--foreground)] disabled:opacity-50`,
						children: [/* @__PURE__ */ i("span", {
							className: "block text-sm font-medium",
							children: e.label
						}), /* @__PURE__ */ a("span", {
							className: "mt-2 block text-xs text-[color:var(--text-muted)]",
							children: [
								e.writable ? "可修改" : "只读",
								" · ",
								e.persistence === "persistent" ? "持久保存" : e.persistence === "memory" ? "内存数据" : "持久性未提供"
							]
						})]
					}, e.id))
				}) : /* @__PURE__ */ i("p", {
					className: "rounded-xl bg-[var(--muted)] p-4 text-[13px] leading-relaxed text-[color:var(--text-muted)]",
					children: "插件尚未公开数据源。空目录不代表插件没有内部状态。"
				}),
				/* @__PURE__ */ i("p", {
					className: "text-[13px] leading-relaxed text-[color:var(--text-muted)]",
					children: "只列出插件主动公开的数据。修改不会读取插件私有状态。"
				}),
				C && /* @__PURE__ */ a("div", {
					className: "space-y-3 rounded-lg bg-[var(--warning)]/10 p-3 text-[13px] text-[color:var(--warning)]",
					children: [
						/* @__PURE__ */ i("p", { children: "当前编辑尚未保存，切换会放弃这些编辑。" }),
						/* @__PURE__ */ i(K, {
							onClick: () => j(C),
							children: "放弃编辑并切换"
						}),
						/* @__PURE__ */ i(K, {
							onClick: () => w(""),
							children: "继续编辑"
						})
					]
				})
			]
		}), !D || !E ? /* @__PURE__ */ a(X, {
			title: D ? "正在读取公开数据" : "选择一个公开数据源",
			children: ["在左侧选择数据后，可以查看业务字段、只读状态和生效方式。", t.dataNotice && /* @__PURE__ */ i("p", {
				className: "mt-3",
				children: t.dataNotice
			})]
		}) : /* @__PURE__ */ a("section", {
			className: "min-w-0 space-y-5",
			children: [
				/* @__PURE__ */ a("div", {
					className: "space-y-2",
					children: [
						/* @__PURE__ */ i("h3", {
							className: "text-lg font-semibold",
							children: D.label
						}),
						/* @__PURE__ */ a("p", {
							className: "text-sm text-[color:var(--warning)]",
							children: [g ? "有未保存修改 · " : "", F]
						}),
						!D.writable && /* @__PURE__ */ i(q, { children: "只读数据源" })
					]
				}),
				t.dataNotice && /* @__PURE__ */ i("p", {
					role: "status",
					className: "rounded-xl bg-[var(--warning)]/10 p-4 text-sm leading-relaxed text-[color:var(--warning)]",
					children: t.dataNotice
				}),
				t.dataConflict && /* @__PURE__ */ a("div", {
					role: "alert",
					className: "space-y-2 rounded-xl bg-[var(--warning)]/10 p-5 text-sm leading-relaxed text-[color:var(--warning)]",
					children: [/* @__PURE__ */ i("h4", {
						className: "font-semibold",
						children: "数据已发生变化，你的编辑已保留"
					}), /* @__PURE__ */ i("p", { children: "其他调用已经更新了这份数据。本次保存未覆盖新值，请读取最新值后比较。" })]
				}),
				/* @__PURE__ */ i("fieldset", {
					disabled: k || !D.writable,
					className: "min-w-0 space-y-5 disabled:opacity-60",
					children: _t(D.schema) && x(m) ? Object.entries(s(s(D.schema).properties)).map(([e, t]) => /* @__PURE__ */ i("fieldset", {
						disabled: s(t).readOnly === !0,
						children: /* @__PURE__ */ i(bt, {
							name: e,
							schema: d(t),
							value: m[e],
							required: c(s(D.schema).required).includes(e),
							onChange: (t) => {
								if (!x(m)) return;
								let n = { ...m };
								t === void 0 ? delete n[e] : n[e] = t, M(n);
							},
							onError: (t) => y((n) => ({
								...n,
								[e]: t
							}))
						})
					}, e)) : /* @__PURE__ */ i(yt, {
						value: m,
						label: "公开数据JSON",
						onChange: M,
						onError: (e) => y({ json: e })
					}, `${o}:${u}`)
				}),
				O && /* @__PURE__ */ a("div", {
					className: "space-y-4 rounded-xl border border-[var(--hairline)] bg-[var(--muted)] p-4",
					children: [
						/* @__PURE__ */ i("h4", {
							className: "text-sm font-semibold",
							children: "最新值已读取，你的编辑仍保留"
						}),
						/* @__PURE__ */ i(Y, {
							value: E.value,
							label: "查看刚读取的最新值"
						}),
						/* @__PURE__ */ i("p", {
							className: "text-[13px] text-[color:var(--text-muted)]",
							children: "比较后明确选择要保留的内容；这里不会自动保存。"
						}),
						/* @__PURE__ */ a("div", {
							className: "flex flex-wrap gap-3",
							children: [/* @__PURE__ */ i(K, {
								onClick: () => {
									p(E.revision);
								},
								children: "保留我的编辑，使用最新修订"
							}), /* @__PURE__ */ i(K, {
								onClick: () => {
									_(!1), h(E.value), S(JSON.stringify(E.value, null, 2)), p(E.revision);
								},
								children: "采用最新值，放弃我的编辑"
							})]
						})
					]
				}),
				/* @__PURE__ */ a("details", {
					className: "text-[13px] text-[color:var(--text-muted)]",
					children: [/* @__PURE__ */ i("summary", {
						className: "cursor-pointer",
						children: "高级 JSON 与修订信息"
					}), /* @__PURE__ */ a("div", {
						className: "mt-3 space-y-3",
						children: [
							/* @__PURE__ */ a("p", {
								className: "break-all",
								children: ["当前编辑基于修订 ", /* @__PURE__ */ i("code", { children: u })]
							}),
							!D.schemaComplete && /* @__PURE__ */ i("p", {
								className: "text-[color:var(--warning)]",
								children: "模式含被省略的敏感字段，不能用脱敏占位值恢复秘密。"
							}),
							/* @__PURE__ */ i(Ee, {
								"aria-label": "高级数据JSON",
								className: "min-h-40 w-full font-mono",
								disabled: k || !D.writable,
								value: b,
								onChange: (e) => {
									S(e.currentTarget.value), _(!0);
									try {
										h(f(e.currentTarget.value)), y({});
									} catch (e) {
										y({ json: e instanceof Error ? e.message : "JSON无效" });
									}
								}
							}),
							/* @__PURE__ */ i(Y, {
								value: D.schema,
								label: "公开数据模式"
							})
						]
					})]
				}),
				P.length > 0 && /* @__PURE__ */ i("ul", {
					role: "alert",
					className: "list-inside list-disc text-[13px] text-[color:var(--destructive)]",
					children: P.map((e, t) => /* @__PURE__ */ i("li", { children: e }, t))
				}),
				/* @__PURE__ */ a("div", {
					className: "flex flex-wrap gap-3",
					children: [D.writable && !t.dataConflict && !t.error?.unconfirmed && /* @__PURE__ */ i(K, {
						primary: !0,
						disabled: k || !g || !u || !!O || P.length > 0,
						onClick: () => void N(),
						children: "保存这次修改"
					}), /* @__PURE__ */ i(K, {
						primary: t.dataConflict || t.error?.unconfirmed === !0,
						disabled: k,
						onClick: () => void n.readDataSource(o),
						children: t.error?.unconfirmed ? "读取实际状态并比较" : g || t.dataConflict ? "读取最新值并比较" : "重新读取数据"
					})]
				})
			]
		})]
	});
}
//#endregion
//#region examples/browser-debugger/src/view.tsx
var Vt = {
	process: "调用记录",
	tree: "界面检查",
	data: "查看数据",
	invoke: "调用能力",
	logs: "事件与日志",
	details: "技术详情",
	report: "保存报告"
};
function Ht({ controller: t, context: n }) {
	let o = e.useSyncExternalStore(t.subscribe, t.snapshot, t.snapshot), [s, c] = e.useState("process"), [l, u] = e.useState(!1), [d, f] = e.useState(""), [p, m] = e.useState({
		x: 112,
		y: 48,
		width: 1200,
		height: 704
	}), [h, g] = e.useState({
		x: 16,
		y: 16,
		side: "right"
	}), [_, v] = e.useState(null), y = e.useRef(null), b = e.useRef(null), x = e.useRef(null), S = e.useRef(!1), C = e.useRef(null), w = () => {
		let e = b.current?.ownerDocument.defaultView;
		return {
			width: e?.innerWidth ?? 1424,
			height: e?.innerHeight ?? 805
		};
	};
	e.useEffect(() => {
		let e = b.current?.ownerDocument.defaultView;
		if (!e) return;
		let t = w();
		m(Ke(t)), g({
			...Ye(e.innerWidth - 72, e.innerHeight - 64, t, !0),
			side: "right"
		});
		let n = () => {
			let e = w();
			m((t) => Ge(t, e)), g((t) => ({
				...Ye(t.side === "left" ? 0 : e.width, t.y, e, !0),
				side: t.side
			}));
		};
		return e.addEventListener("resize", n), () => e.removeEventListener("resize", n);
	}, []), e.useEffect(() => {
		let e = b.current?.ownerDocument;
		if (e && !o.open) return et(e, () => {
			C.current?.mode !== "ball" && g((t) => {
				let n = Ye(t.x, t.y, w(), !1, $e(e, t.x));
				return n.x === t.x && n.y === t.y ? t : {
					...t,
					...n
				};
			});
		});
	}, [o.open]), e.useEffect(() => {
		if (!o.open) return;
		let e = requestAnimationFrame(() => y.current?.focus());
		return () => cancelAnimationFrame(e);
	}, [o.open]), e.useEffect(() => {
		o.requested && c("targets");
	}, [o.requested]), e.useEffect(() => {
		o.observers[0] && (c("process"), u(!1));
	}, [o.observers[0]?.sessionId]), e.useEffect(() => {
		if (!o.open) return;
		let e = !1, n = !1, r = setInterval(() => {
			e || t.snapshot().busy || (e = !0, (async () => {
				try {
					await t.checkConnection(), !n && !l && o.sessionId && s === "process" && await t.refreshActivity();
				} finally {
					e = !1;
				}
			})());
		}, 5e3);
		return () => {
			n = !0, clearInterval(r);
		};
	}, [
		o.open,
		o.sessionId,
		s,
		l,
		t
	]), e.useEffect(() => {
		if (!o.busy?.startsWith("拾取")) return;
		let e = b.current?.ownerDocument, n = (e) => {
			e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), t.cancel(), y.current?.focus());
		};
		return e?.addEventListener("keydown", n, !0), () => e?.removeEventListener("keydown", n, !0);
	}, [o.busy, t]);
	function T() {
		t.collapse(), v(null), requestAnimationFrame(() => b.current?.focus());
	}
	function E(e, t) {
		t.button === 0 && (e === "move" && t.target instanceof Element && t.target.closest("button,input,select,textarea,a") || (t.currentTarget.setPointerCapture(t.pointerId), C.current = {
			mode: e,
			pointerId: t.pointerId,
			x: t.clientX,
			y: t.clientY,
			rect: p,
			ball: h,
			moved: !1
		}));
	}
	function D(e) {
		let t = C.current;
		if (!t || t.pointerId !== e.pointerId) return;
		let n = e.clientX - t.x, r = e.clientY - t.y;
		Math.abs(n) + Math.abs(r) > 5 && (t.moved = !0), t.moved && (t.mode === "ball" ? g({
			...t.ball,
			...Ye(t.ball.x + n, t.ball.y + r, w(), !1)
		}) : t.mode === "move" ? m(Ge({
			...t.rect,
			x: t.rect.x + n,
			y: t.rect.y + r
		}, w())) : m(Ge({
			...t.rect,
			width: t.rect.width + n,
			height: t.rect.height + r
		}, w())));
	}
	function O(e) {
		let t = C.current;
		t && t.pointerId === e.pointerId && (e.currentTarget.hasPointerCapture(e.pointerId) && e.currentTarget.releasePointerCapture(e.pointerId), C.current = null, t.mode === "ball" && t.moved ? (g((e) => {
			let t = w(), n = Ye(e.x, e.y, t, !0), r = b.current?.ownerDocument;
			return {
				...r ? Ye(n.x, n.y, t, !1, $e(r, n.x)) : n,
				side: e.x + 24 < t.width / 2 ? "left" : "right"
			};
		}), S.current = !0) : t.mode === "move" && t.moved && m((e) => qe(e, w())));
	}
	let k = {
		"--df-x": `${p.x}px`,
		"--df-y": `${p.y}px`,
		"--df-width": `${p.width}px`,
		"--df-height": `${p.height}px`
	}, A = {
		"--df-x": `${h.x}px`,
		"--df-y": `${h.y}px`
	}, N = o.stale || !!o.instanceId && !o.connected, F = !!o.sessionId && !o.stale && o.connected && !o.busy, I = s === "targets" || !o.target || !o.sessionId, L = P(o.observers.map((e) => e.target), o.instanceId), R = s === "process" && !I, z = o.activity?.items.find((e) => e.commandId === o.activitySelectedId) ?? (o.activityDetail?.commandId === o.activitySelectedId ? o.activityDetail : null), B = p.width < 880;
	function ee(e) {
		f(e), c("logs"), t.logs(e, !0);
	}
	function te(e) {
		c(e), e === "data" && H(), e === "logs" && f(""), e === "process" && !l && t.refreshActivity();
	}
	async function V() {
		c("tree"), await t.action("pick", null, "", !1, !1);
	}
	function H() {
		c("data"), t.refreshDataSources();
	}
	return /* @__PURE__ */ a("div", {
		"data-deviceforge-debugger": "",
		"data-deviceforge-debugger-internal": "",
		className: "text-[color:var(--foreground)] [&_:focus-visible]:[outline:2px_solid_var(--ring)] [&_:focus-visible]:outline-offset-2",
		children: [
			/* @__PURE__ */ a("style", { children: [tt, "\n      [data-deviceforge-debugger] :is(section, article, div, aside, label, details, input, select, summary, button, span):not(.rounded-full, .studio-queue-pin, .studio-action-button, .studio-action-symbol) {\n        corner-shape: squircle;\n      }\n      [data-deviceforge-debugger] button:enabled:active { opacity: .75 }\n      @media (prefers-reduced-motion: reduce) {\n        [data-deviceforge-debugger] * { transition: none !important; animation: none !important }\n      }\n    "] }),
			/* @__PURE__ */ a(W, {
				variant: "handle",
				ref: b,
				"aria-label": o.open ? "收起调试器" : "打开调试器",
				"aria-expanded": o.open,
				"aria-controls": "deviceforge-debugger-panel",
				className: `${o.open ? "hidden" : "flex"} fixed left-[var(--df-x)] top-[var(--df-y)] z-[2147483001] size-12 touch-none select-none flex-col items-center justify-center rounded-full border border-[var(--studio-divider)] bg-[var(--studio-black)] text-xs font-medium text-[color:var(--studio-white)] shadow-lg hover:bg-[var(--studio-navigation)] focus-visible:ring-2 focus-visible:ring-[var(--surface-card)]`,
				style: A,
				onPointerDown: (e) => E("ball", e),
				onPointerMove: D,
				onPointerUp: O,
				onPointerCancel: O,
				onKeyDown: (e) => {
					if (!e.altKey || !e.key.startsWith("Arrow")) return;
					e.preventDefault();
					let t = e.shiftKey ? 32 : 8;
					g((n) => {
						let r = w(), i = Ye(n.x + (e.key === "ArrowRight" ? t : e.key === "ArrowLeft" ? -t : 0), n.y + (e.key === "ArrowDown" ? t : e.key === "ArrowUp" ? -t : 0), r, !1);
						return {
							...i,
							side: e.key === "ArrowLeft" || e.key === "ArrowRight" ? i.x + 24 < r.width / 2 ? "left" : "right" : n.side
						};
					});
				},
				onClick: () => {
					S.current ? S.current = !1 : o.open ? T() : t.open();
				},
				title: "调试器；拖动吸边，Alt + 方向键移动",
				children: [/* @__PURE__ */ i("span", {
					"aria-hidden": "true",
					className: "text-base text-[color:var(--studio-lime)]",
					children: "⌘"
				}), /* @__PURE__ */ i("span", { children: "调试" })]
			}),
			/* @__PURE__ */ a("section", {
				ref: y,
				id: "deviceforge-debugger-panel",
				role: "dialog",
				"aria-modal": "false",
				"aria-labelledby": "deviceforge-debugger-title",
				tabIndex: -1,
				hidden: !o.open || o.busy?.startsWith("拾取"),
				style: k,
				className: `${!o.open || o.busy?.startsWith("拾取") ? "hidden" : "flex"} fixed left-[var(--df-x)] top-[var(--df-y)] z-[2147483000] h-[var(--df-height)] w-[var(--df-width)] min-w-0 flex-col overflow-hidden rounded-[var(--studio-radius)] border border-[var(--hairline)] bg-[var(--surface-card)] shadow-lg`,
				onKeyDown: (e) => {
					_ ? (e.key.startsWith("Arrow") && (e.preventDefault(), e.stopPropagation(), m((t) => Je(t, e.key, e.shiftKey, w()))), e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), m(Ge(_, w())), v(null), x.current?.focus()), e.key === "Enter" && (e.preventDefault(), e.stopPropagation(), v(null), x.current?.focus())) : e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), o.busy?.startsWith("拾取") ? t.cancel() : T());
				},
				children: [
					/* @__PURE__ */ a("header", {
						className: "flex shrink-0 touch-none flex-wrap items-center gap-x-1 bg-[var(--surface-card)] pr-2 text-[color:var(--foreground)] select-none",
						title: "拖动标题栏移动面板，靠近窗口边缘时吸附",
						onPointerDown: (e) => E("move", e),
						onPointerMove: D,
						onPointerUp: O,
						onPointerCancel: O,
						children: [
							/* @__PURE__ */ i(De, {
								id: "deviceforge-debugger-title",
								title: "插件调试器",
								compact: p.width < 440,
								icon: /* @__PURE__ */ i(U, {
									name: "pulse",
									size: 26
								}),
								online: !N && o.connected,
								status: N ? "已断开" : o.connected ? "已连接" : "待连接"
							}),
							/* @__PURE__ */ i("span", { className: "mr-auto" }),
							o.sessionId && I ? /* @__PURE__ */ i(W, {
								className: p.width < 420 ? "order-last w-full text-left" : "",
								onClick: () => {
									t.clearRequested(), c("process");
								},
								children: "返回记录"
							}) : !I && o.target && /* @__PURE__ */ a("div", {
								className: `${B ? "order-last w-full pl-3 pb-2" : "max-w-[48%] mr-3"} flex min-w-0 items-center gap-2`,
								children: [/* @__PURE__ */ a("label", {
									className: "flex min-w-0 flex-1 items-center gap-2 text-xs text-[color:var(--text-muted)]",
									children: [/* @__PURE__ */ i("span", {
										className: "shrink-0",
										children: "操作插件"
									}), L.length < 2 ? /* @__PURE__ */ i("strong", {
										className: "truncate text-sm text-[color:var(--foreground)]",
										children: M(o.target)
									}) : /* @__PURE__ */ i(G, {
										"aria-label": "操作插件",
										className: "flex-1",
										value: j(o.target),
										disabled: !!o.busy,
										onChange: (e) => void t.activatePlugin(e.currentTarget.value),
										children: L.map((e) => /* @__PURE__ */ i("option", {
											value: e.key,
											children: e.name
										}, e.key))
									})]
								}), /* @__PURE__ */ a(W, {
									className: "bg-[var(--surface-chrome)]",
									onClick: () => c("targets"),
									children: [
										"更换插件 (",
										L.length,
										")"
									]
								})]
							}),
							/* @__PURE__ */ i(W, {
								"aria-label": "收起调试器，保留会话",
								onClick: T,
								children: "收起"
							}),
							/* @__PURE__ */ i(W, {
								variant: "icon",
								"aria-label": "关闭调试会话，保留悬浮入口",
								onClick: () => {
									t.close().then(() => b.current?.focus());
								},
								children: /* @__PURE__ */ i(U, {
									name: "close",
									size: 18
								})
							})
						]
					}),
					!I && /* @__PURE__ */ i("nav", {
						"aria-label": "调试工具",
						className: `${B ? "gap-x-3 px-3" : "gap-6 px-5"} flex min-h-12 shrink-0 flex-wrap items-stretch border-b-2 border-[var(--studio-black)] py-1.5`,
						children: Object.keys(Vt).map((e) => /* @__PURE__ */ i(Re, {
							"aria-pressed": e === s,
							className: e === "report" ? "ml-auto" : "",
							onClick: () => te(e),
							children: Vt[e]
						}, e))
					}),
					/* @__PURE__ */ a("div", {
						className: `${R || I ? "flex flex-col overflow-hidden" : "overflow-auto p-6"} min-h-0 flex-1`,
						children: [
							o.error && /* @__PURE__ */ a("div", {
								role: "alert",
								className: `${R || I ? "mx-4 my-2 max-h-28 shrink-0 overflow-auto" : "mb-3"} space-y-2 rounded-md bg-[var(--destructive)]/5 p-3 text-[13px] text-[color:var(--destructive)]`,
								children: [
									/* @__PURE__ */ i("p", { children: o.error.message }),
									/* @__PURE__ */ i("code", {
										className: "block break-all text-xs",
										children: o.error.code
									}),
									/* @__PURE__ */ i(Q, { value: o.error.logId })
								]
							}),
							N && /* @__PURE__ */ a("div", {
								className: `${R ? "shrink-0 border-b border-[var(--hairline)] bg-[var(--warning)]/10 px-6 py-3" : "mb-4"} flex flex-wrap items-center gap-3 text-[13px] text-[color:var(--warning)]`,
								children: [/* @__PURE__ */ a("span", {
									className: "mr-auto",
									children: [o.target ? "最后观测已过期；" : "调试连接已断开；", "重新连接只恢复观察，不重放先前动作。"]
								}), /* @__PURE__ */ i(K, {
									disabled: !!o.busy,
									onClick: () => void t.reconnect(!0),
									children: o.target ? "重新连接并核对目标" : "重新连接调试器"
								})]
							}),
							I ? /* @__PURE__ */ i(ft, {
								ui: n.ui,
								state: o,
								controller: t,
								narrow: B
							}) : /* @__PURE__ */ a(r, { children: [
								s === "process" && /* @__PURE__ */ i(Rt, {
									state: o,
									controller: t,
									narrow: B,
									onLogs: ee,
									onData: H,
									onInspect: () => void V(),
									onDetails: () => c("details"),
									onTargets: () => c("targets")
								}, o.observers[0]?.sessionId),
								s === "logs" && /* @__PURE__ */ i(ot, {
									state: o,
									controller: t,
									initialQuery: d
								}),
								s === "tree" && /* @__PURE__ */ a(r, { children: [
									/* @__PURE__ */ a("div", {
										className: "mb-4 flex flex-wrap items-center gap-3",
										children: [/* @__PURE__ */ i(K, {
											primary: !0,
											disabled: !F || o.target?.kind !== "browser",
											onClick: () => void V(),
											children: "在页面上选择"
										}), o.target?.kind === "server" && /* @__PURE__ */ i("span", {
											className: "text-sm",
											children: "该插件没有可检查的页面。"
										})]
									}),
									/* @__PURE__ */ i(at, { value: o.result }),
									/* @__PURE__ */ a("details", {
										open: !0,
										className: "mt-4 rounded-xl border border-[var(--hairline)] p-4",
										children: [/* @__PURE__ */ i("summary", {
											className: "cursor-pointer text-sm font-medium",
											children: "节点树、属性与界面检查工具"
										}), /* @__PURE__ */ i("div", {
											className: "mt-4",
											children: /* @__PURE__ */ i(ut, {
												state: o,
												controller: t
											})
										})]
									})
								] }),
								s === "data" && /* @__PURE__ */ i(Bt, {
									state: o,
									controller: t,
									narrow: p.width < 1040
								}),
								s === "invoke" && /* @__PURE__ */ a(r, { children: [/* @__PURE__ */ i(xt, {
									state: o,
									controller: t
								}, o.sessionId), /* @__PURE__ */ i("div", {
									className: "mt-4",
									children: /* @__PURE__ */ i(at, { value: o.result })
								})] }),
								s === "details" && /* @__PURE__ */ i(zt, {
									state: o,
									controller: t,
									context: n,
									onInvoke: () => c("invoke"),
									onResize: () => {
										v(p), x.current?.focus();
									}
								}),
								s === "report" && /* @__PURE__ */ i(kt, {
									state: o,
									controller: t,
									context: n
								}, o.sessionId)
							] })
						]
					}),
					/* @__PURE__ */ a("footer", {
						className: "relative flex min-h-9 shrink-0 items-center gap-3 border-t border-[var(--hairline)] bg-[var(--surface-chrome)] pl-5 pr-10 text-xs text-[color:var(--text-muted)]",
						children: [
							/* @__PURE__ */ i("span", {
								className: "mr-auto min-w-0 truncate",
								title: o.notice,
								children: o.busy || (I ? o.sessionId ? "会话保留中" : "尚未开始调试" : R ? `正在观察 ${L.length} 个插件 · ${l ? "自动刷新已暂停" : o.activityFollowing ? "跟随最新" : z ? "已固定第 " + z.sequence + " 条" : "已停止跟随"}` : s === "report" ? `仅导出操作插件 · ${o.target && M(o.target)}` : o.notice)
							}),
							R && /* @__PURE__ */ a(W, {
								className: "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 font-medium text-[color:var(--foreground)] hover:bg-[var(--studio-selected)]",
								onClick: () => {
									l && t.refreshActivity(), u(!l);
								},
								children: [/* @__PURE__ */ i(U, { name: l ? "play" : "pulse" }), l ? "继续刷新" : "暂停刷新"]
							}),
							o.busy && /* @__PURE__ */ i(K, {
								onClick: () => t.cancel(),
								children: "停止等待"
							}),
							/* @__PURE__ */ i("span", {
								role: "status",
								className: "sr-only",
								children: _ ? "方向键每次8像素，Shift32像素；Enter应用，Esc取消" : o.notice
							}),
							_ && /* @__PURE__ */ i(W, {
								ref: x,
								className: "text-[13px] font-medium text-[color:var(--studio-action-ink)]",
								onClick: () => v(null),
								children: "完成尺寸调整"
							}),
							/* @__PURE__ */ i(W, {
								variant: "handle",
								"aria-label": "拖动调整调试面板尺寸",
								className: "absolute right-0 bottom-0 flex size-7 touch-none cursor-se-resize items-center justify-center rounded-br-xl text-lg text-[color:var(--text-muted)] focus-visible:-outline-offset-2!",
								onPointerDown: (e) => E("resize", e),
								onPointerMove: D,
								onPointerUp: O,
								onPointerCancel: O,
								onKeyDown: (e) => {
									e.key.startsWith("Arrow") && (e.preventDefault(), m((t) => Je(t, e.key, e.shiftKey, w())));
								},
								children: "╱╱"
							})
						]
					})
				]
			}),
			o.open && o.busy?.startsWith("拾取") && /* @__PURE__ */ a("div", {
				role: "status",
				className: "fixed bottom-6 left-1/2 z-[2147483001] -translate-x-1/2 rounded-full border border-[var(--hairline)] bg-[var(--surface-raised)] px-5 py-3 text-sm shadow-lg",
				children: ["在页面上选择元素 · Esc 取消 ", /* @__PURE__ */ i(K, {
					onClick: () => t.cancel(),
					children: "取消选择"
				})]
			})
		]
	});
}
//#endregion
//#region examples/browser-debugger/src/controller-data.ts
function Ut(e, t) {
	let n = O(e, t);
	if (!n || n.sourceId !== t) throw Error("插件数据回执缺少有效的源标识、修订或业务值，或来自其他数据源");
	return n;
}
function Wt(e) {
	return {
		refreshDataSources: () => e.run("读取数据源目录", async (t) => {
			let n = await e.tool("data_catalog", {}, t);
			e.patch({
				dataSources: D(n),
				dataNotice: l(s(n).coverage, "已读取插件主动登记的数据源；空目录不代表插件没有内部状态。")
			});
		}),
		readDataSource: (t, n = null) => e.run("读取插件数据", async (r) => {
			if (!e.snapshot().dataSources.some((e) => e.id === t)) throw Error("请先刷新并选择当前目标已登记的数据源");
			let i = Ut(await e.tool("data_read", {
				source_id: t,
				query: n
			}, r), t);
			e.patch({
				dataSnapshot: i,
				dataConflict: !1,
				dataNotice: "已读取当前数据与修订。"
			});
		}),
		writeDataSource: (t, n, r, i) => e.run("保存插件数据", async (a) => {
			if (!e.snapshot().dataSources.find((e) => e.id === t)?.writable) throw Error("当前数据源只读或尚未登记");
			if (!i) throw Error("数据写入需要明确确认本次完整替换");
			try {
				let o = Ut(await e.tool("data_write", {
					source_id: t,
					expected_revision: n,
					value: r,
					confirmed: i
				}, a), t);
				e.patch({
					dataSnapshot: o,
					dataConflict: !1,
					dataNotice: o.runtimeApplied === "pending" ? `已保存，待${o.applyPolicy === "reload" ? "重载" : "下次调用"}生效。` : "已保存并完成回读。"
				});
			} catch (t) {
				a.throwIfAborted();
				let n = m(t);
				throw /^(debugger_)?(revision_conflict|data_conflict)$/.test(n.code) ? e.patch({
					dataConflict: !0,
					dataNotice: "数据已发生变化；你的编辑已保留，请读取最新值并比较后再保存。"
				}) : e.patch({ dataNotice: n.unconfirmed ? "保存结果未确认，请读取实际状态；不会自动重放写入。" : n.message }), t;
			}
		})
	};
}
//#endregion
//#region examples/browser-debugger/src/activity-history.ts
var Gt = 500;
function Kt(e, t, n, r, i) {
	let a = /* @__PURE__ */ new Map();
	for (let t of e?.items ?? []) a.set(t.commandId, t);
	for (let e of t.items) a.set(e.commandId, e);
	n && !a.has(n.commandId) && a.set(n.commandId, n);
	let o = [...a.values()].sort((e, t) => t.sequence - e.sequence), s = o.slice(0, Gt), c = r ? a.get(r) : void 0;
	c && !s.some((e) => e.commandId === c.commandId) && (s.pop(), s.push(c), s.sort((e, t) => t.sequence - e.sequence));
	let l = e?.items[0]?.sequence, u = t.items.some((t) => e?.items.some((e) => e.commandId === t.commandId)), d = l !== void 0 && (u || t.nextBefore === null || t.nextBefore <= l), f = !i && d && e ? e.nextBefore : t.nextBefore;
	return {
		...t,
		items: s,
		nextBefore: f,
		gap: t.gap || e?.gap === !0 || o.length > s.length
	};
}
function qt(e) {
	return Math.max(0, ...e.filter((e) => e.tool !== "inspect").map((e) => e.sequence));
}
function Jt(e, t) {
	return e.filter((e) => e.tool !== "inspect" && e.sequence > t).length;
}
function Yt(e, t, n, r) {
	let i = [], a = t.map(({ observer: t, page: n }) => {
		if (!n) return t;
		let a = g(t.target), { nextBefore: o } = Kt(e && {
			...e,
			nextBefore: t.nextBefore,
			items: e.items.filter((e) => e.source && g(e.source) === a)
		}, n, null, null, r);
		return i.push(...n.items.map((e) => ({
			...e,
			source: t.target
		}))), {
			...t,
			nextBefore: o,
			issue: n.unavailable ?? void 0
		};
	}), o = Math.max(0, ...a.map((e) => e.nextBefore ?? 0)), s = Kt(e, {
		target: a.length === 1 ? a[0].target : null,
		items: i,
		nextBefore: o || null,
		retainedOnly: !0,
		gap: t.some((e) => e.page?.gap),
		...a.length === 1 && a[0]?.issue ? { unavailable: a[0].issue } : {}
	}, null, n, !0), c = i.sort((e, t) => t.sequence - e.sequence);
	return {
		activity: s,
		observers: a,
		latest: c.find((e) => e.tool !== "inspect") ?? c[0]
	};
}
//#endregion
//#region examples/browser-debugger/src/controller.ts
function Xt(e) {
	let t = A(e), n = new AbortController(), r = /* @__PURE__ */ new Set(), i = /* @__PURE__ */ new Set(), a = /* @__PURE__ */ new Map(), o = new AbortController(), f = 0, p = !1, x = 0, S = null, C = 0, T = {
		open: !1,
		busy: null,
		connected: !1,
		stale: !1,
		instanceId: null,
		targets: [],
		target: null,
		sessionId: null,
		sessionState: "none",
		sessionCleanupSupported: !!e.debug?.registerSession,
		capabilities: null,
		inspection: null,
		roots: [],
		rootId: "",
		tree: null,
		trees: [],
		selectedNodeId: "",
		queries: null,
		entries: [],
		events: [],
		cursor: 0,
		eventGap: !1,
		droppedEvents: 0,
		result: null,
		report: null,
		overview: null,
		installation: null,
		logs: null,
		observers: [],
		activity: null,
		activityDetail: null,
		activitySelectedId: null,
		activityFollowing: !0,
		activityNewCount: 0,
		activityDetailState: "idle",
		dataSources: [],
		dataSnapshot: null,
		dataConflict: !1,
		dataNotice: null,
		requested: null,
		error: null,
		notice: "首次只显示调试入口；打开后连接，明确选择目标后才采集。",
		logId: null
	}, E = () => T;
	function D(e) {
		if (!p) {
			T = {
				...T,
				...e
			};
			for (let e of r) e();
		}
	}
	function O(e, t, n, r, i) {
		let a = {
			key: `local-${++x}`,
			sequence: x,
			target: i?.target ?? T.target,
			sessionId: i?.sessionId ?? T.sessionId ?? "",
			level: n,
			label: e,
			logId: r,
			raw: t
		};
		D({ events: [...T.events, a].slice(-500) });
	}
	function M() {
		return o.abort(), o = new AbortController(), f++, f;
	}
	let P = () => Math.min(12e4, Math.max(45e3, u(s(T.capabilities).reload_timeout_ms, 5e4)));
	async function F(t, r, i = !1, a = 15e3) {
		if (p || e.signal.aborted) return;
		if (T.busy && !i) {
			D({ notice: `正在${T.busy}，可取消当前等待后再操作。` });
			return;
		}
		i && M();
		let s = f, c = AbortSignal.any([
			o.signal,
			n.signal,
			e.signal,
			AbortSignal.timeout(a)
		]);
		D({
			busy: t,
			error: null
		});
		try {
			await h(r(c), c);
		} catch (e) {
			if (s !== f || p) return;
			let n = m(e);
			O(t, {
				code: n.code,
				message: n.message,
				unconfirmed: n.unconfirmed
			}, "error", n.logId), D({
				error: n,
				logId: n.logId ?? T.logId,
				notice: n.unconfirmed ? "结果未确认；请查询状态，独立新操作仍可显式发起。不会自动重放。" : n.message
			}), /disconnect|inactive_session|stale_target|target_changed|wrong_instance|stale_generation/.test(n.code) && D({
				stale: !0,
				connected: !1,
				sessionState: "disconnected"
			});
		} finally {
			!p && s === f && D({ busy: null });
		}
	}
	async function I(e, n, r, i = T.sessionId) {
		if (!i || !T.target) throw Error("请先明确选择调试目标并打开会话");
		if (T.stale || !T.connected) throw Error("当前为过期只读快照，请重新连接并核对目标代次");
		let a = await t.call(e, {
			session_id: i,
			parameters: n
		}, r, e === "reload" ? P() : 15e3);
		return r.throwIfAborted(), D({ logId: a.logId ?? T.logId }), a.data;
	}
	async function L({ sessionId: e, target: n }, r, i) {
		if (!e || !n) throw Error("请先明确选择调试目标并打开会话");
		try {
			let n = await t.call("activity", {
				session_id: e,
				...r
			}, i);
			return i.throwIfAborted(), D({ logId: n.logId ?? T.logId }), n.data;
		} catch (e) {
			let t = m(e);
			if (!i.aborted && r.command_id === void 0 && /(?:capability_unavailable|tool_(?:not_found|unavailable)|unknown_tool|service_unavailable)$/.test(t.code)) return {
				target: _(n),
				items: [],
				next_before: null,
				gap: !1,
				retained_only: !0,
				unavailable: "当前后端尚不支持调试活动查询，请正常更新宿主；仍可手动检查。"
			};
			throw e;
		}
	}
	async function R(e, t) {
		let n = T.activity?.items.find((t) => t.commandId === e)?.source, r = n ? T.observers.find((e) => g(e.target) === g(n)) : T.observers.length === 1 ? T.observers[0] : null;
		if (!r) throw Error("无法确认此记录所属的插件，请刷新记录");
		let i = w(await L(r, { command_id: e }, t), r.target);
		t.throwIfAborted();
		let a = i.items.find((t) => t.commandId === e);
		if (!a) throw Error("找不到当前目标的调试调用记录");
		return {
			...a,
			source: r.target
		};
	}
	async function z(e, t) {
		let n = e !== void 0, r = await Promise.all(T.observers.map(async (r) => {
			let i = T.observers.length === 1 ? e : r.nextBefore;
			if (n && i == null) return {
				observer: r,
				page: null
			};
			try {
				return {
					observer: r,
					page: w(await L(r, {
						limit: 20,
						...n && i != null ? { before: i } : {}
					}, t), r.target)
				};
			} catch (e) {
				if (t.aborted || T.observers.length === 1) throw e;
				return {
					observer: {
						...r,
						issue: m(e).message
					},
					page: null
				};
			}
		}));
		t.throwIfAborted();
		let { activity: i, observers: a, latest: o } = Yt(T.activity, r, S, n), s = S ?? o?.commandId;
		if (D({
			activity: i,
			observers: a,
			activityNewCount: S ? Jt(i.items, C) : 0,
			...e === void 0 ? {
				activitySelectedId: s ?? null,
				activityFollowing: S === null,
				activityDetail: T.activityDetail?.commandId === s ? T.activityDetail : null,
				activityDetailState: s ? "loading" : "idle"
			} : {}
		}), e === void 0 && s) try {
			let e = await R(s, t);
			t.throwIfAborted(), D({
				activityDetail: e,
				activityDetailState: "ready"
			});
		} catch (e) {
			throw t.aborted || D({ activityDetailState: "failed" }), e;
		}
		D({ notice: i.gap ? "调试调用历史存在淘汰缺口；仅展示当前仍保留的公开记录。" : "调试调用记录已更新。" });
	}
	function B(e, t = !1) {
		let n = s(e), r = b(n.tree);
		if (!r) {
			let e = c(n.roots).map((e) => ({
				id: l(s(e).root_id),
				label: l(s(e).contribution_id)
			})).filter((e) => e.id);
			D({
				notice: l(n.reason, "当前目标未提供可读取的 UI 树"),
				...e.length ? { roots: e } : {}
			});
			return;
		}
		let i = T.tree, a = t && i?.id === r.id ? {
			...r,
			nodes: [...new Map([...i.nodes, ...r.nodes].map((e) => [e.id, e])).values()]
		} : r;
		D({
			tree: a,
			trees: [...T.trees.filter((e) => e.id !== a.id), a].slice(-10),
			rootId: l(n.root_id, T.rootId),
			stale: !1,
			queries: null,
			selectedNodeId: a.nodes.some((e) => e.id === T.selectedNodeId) ? T.selectedNodeId : "",
			notice: "已读取观测结构；可观测不等于可插入，DOM 存在不证明像素可见或业务成功。"
		});
	}
	function ee(e) {
		let t = T.tree;
		if (!t) return;
		let n = b({
			id: t.id,
			observedAt: t.observedAt,
			nodes: c(s(e).nodes)
		});
		n && D({ tree: {
			...t,
			nodes: [...new Map([...t.nodes, ...n.nodes].map((e) => [e.id, e])).values()]
		} });
	}
	async function te(e, t) {
		let n = T.target;
		if (!n) throw Error("请先选择插件");
		let r = T.observers.filter((e) => j(e.target) === j(n)), i = await I("inspect", {}, e), a = [];
		for (let t of r) try {
			let n = t.sessionId === T.sessionId ? i : await I("inspect", {}, e, t.sessionId);
			for (let e of k(n)) a.push({
				...e,
				ownerSession: t.sessionId,
				...r.length > 1 && {
					ownerKind: t.target.kind,
					key: JSON.stringify([t.sessionId, e.key])
				}
			});
		} catch (n) {
			e.throwIfAborted(), O("读取公开目录失败", d(m(n).message), "error", m(n).logId, t);
		}
		let o = c(s(i).roots).map((e) => ({
			id: l(s(e).root_id),
			label: l(s(e).contribution_id)
		})).filter((e) => e.id);
		D({
			inspection: i,
			entries: a,
			roots: o,
			rootId: o.some((e) => e.id === T.rootId) ? T.rootId : o.length === 1 ? o[0]?.id ?? "" : "",
			notice: o.length > 1 ? "此目标有多个挂载根，请明确选择一个后读取 UI 树。" : "已检查公开目录与代次。"
		}), t && T.target?.kind === "browser" && o.length === 1 && B(await I("ui_tree", { root_id: o[0]?.id ?? "" }, e));
	}
	async function V(n) {
		let r = await t.call("targets", {}, n), i = {};
		if (e.services) try {
			i = s((await e.services.call({
				id: "host.browser-plugins",
				version: "1"
			}, { action: "snapshot" }, n)).data);
		} catch {
			n.throwIfAborted();
		}
		let a = s(i.installations), o = a.known === !0 ? c(a.entries) : [];
		if (s(T.capabilities).installation_directory === !0 && (a.known !== !0 || T.busy === "刷新目标目录" || T.requested?.installationId)) try {
			o = c(s((await t.service("installation", {}, n)).data).installations);
		} catch {
			n.throwIfAborted();
		}
		n.throwIfAborted();
		let l = T.requested;
		l?.installationId && !o.some((e) => s(e).id === l.installationId) && (o = [...o, {
			id: l.installationId,
			components: l.candidates.map((e) => ({
				id: e.pluginId,
				kind: e.kind
			}))
		}]), D({
			targets: N(y(r.data), o, c(i.bundled)),
			logId: r.logId ?? T.logId
		});
	}
	async function H(e, n) {
		await t.call("session", {
			action: "close",
			session_id: e
		}, n), n.throwIfAborted(), i.delete(e);
		let r = a.get(e);
		a.delete(e), await r?.();
	}
	function ne(e) {
		D({
			target: e,
			tree: null,
			trees: [],
			inspection: null,
			roots: [],
			rootId: "",
			entries: [],
			selectedNodeId: "",
			queries: null,
			overview: null,
			cursor: 0,
			eventGap: !1,
			droppedEvents: 0,
			result: null,
			report: null,
			logId: null,
			dataSources: [],
			dataSnapshot: null,
			dataConflict: !1,
			dataNotice: null,
			stale: !1
		});
	}
	async function re(n, r) {
		let o = s((await t.call("session", {
			action: "open",
			target: _(n)
		}, r)).data), c = l(o.session_id);
		if (c && i.add(c), c && e.debug?.registerSession && a.set(c, e.debug.registerSession(c)), r.throwIfAborted(), !c || o.state !== "active") throw Error("宿主没有返回有效活动会话");
		let u = v(o.target);
		if (!u || g(u) !== g(n)) throw Error("会话身份与明确选定目标不一致");
		return {
			target: n,
			sessionId: c,
			nextBefore: null
		};
	}
	async function ie(e) {
		let t = await Promise.allSettled([...i].map((t) => H(t, e)));
		e.throwIfAborted();
		let n = t.find((e) => e.status === "rejected");
		if (n) throw n.reason;
	}
	async function ae(e) {
		let t = [...new Map(e.map((e) => [g(e), e])).values()], n = t[0];
		n && await F("切换目标", async (e) => {
			S = null, C = 0, ne(n), D({
				sessionId: null,
				sessionState: "opening",
				observers: [],
				activity: null,
				activityDetail: null,
				activitySelectedId: null,
				activityFollowing: !0,
				activityNewCount: 0,
				activityDetailState: "idle",
				notice: "正在连接所选插件"
			}), await ie(e);
			let r = [];
			try {
				for (let n of t) r.push(await re(n, e));
				e.throwIfAborted();
			} catch (t) {
				throw e.aborted || await ie(e), t;
			}
			D({
				observers: r,
				sessionId: r[0].sessionId,
				sessionState: "active",
				connected: !0,
				requested: null
			});
			try {
				await te(e, !1);
			} catch (t) {
				if (e.throwIfAborted(), r.length === 1) throw t;
				D({ error: m(t) });
			}
			await z(void 0, e);
		}, !0);
	}
	function oe(e) {
		return F("切换操作插件", async (n) => {
			let r = T.observers.filter((t) => j(t.target) === e), i = r.find((e) => e.target.kind === "browser") ?? r[0];
			if (!i) throw Error("请重新选择插件");
			let a = i.sessionId, o = await t.call("session", {
				action: "get",
				session_id: a
			}, n);
			n.throwIfAborted();
			let c = s(o.data), l = v(c.target);
			if (c.state !== "active" || !l || g(l) !== g(i.target)) throw Error("该插件的会话已过期，请重新选择插件");
			ne(i.target), D({
				sessionId: a,
				sessionState: "active",
				connected: !0
			}), await te(n, !1);
		});
	}
	async function se() {
		p || T.busy || !T.open || await F("核对连接", async (e) => {
			let n = await t.service("status", {}, e);
			e.throwIfAborted();
			let r = s(s(n.data).bridge), i = l(r.instanceId) || l(r.instance_id), a = r.state === "connected";
			if (D({ capabilities: n.data }), (!T.target || T.target.kind === "browser" && T.target.instanceId === T.instanceId) && (!a || i !== T.instanceId)) D({
				connected: !1,
				stale: !0,
				sessionState: "disconnected",
				notice: l(r.reason, "连接已断开或实例已更换；保留最后快照，只读查看，不自动重放。")
			});
			else if (T.sessionId) {
				let n = await t.call("session", {
					action: "get",
					session_id: T.sessionId
				}, e);
				e.throwIfAborted();
				let r = s(n.data), i = v(r.target);
				(r.state !== "active" || !i || !T.target || g(i) !== g(T.target)) && D({
					stale: !0,
					connected: !1,
					sessionState: l(r.state, "target_changed"),
					notice: "会话或目标代次已改变，最后快照已过期；请明确重新选择当前目标。"
				});
			}
		});
	}
	async function ce(e, t) {
		if (T.target?.kind === "server" && T.sessionId) return V(e);
		D({
			connected: !1,
			stale: !0,
			sessionState: "disconnected",
			notice: t + "。可选择服务器插件，浏览器插件请在更新宿主后重新连接。"
		}), await V(e);
	}
	async function le() {
		D({ open: !0 }), await F("连接调试桥", async (e) => {
			let n = await t.service("capabilities", {}, e);
			e.throwIfAborted(), D({ capabilities: n.data });
			let r = s(s(n.data).bridge);
			if (r.state === "disconnected") return D({
				instanceId: l(r.instanceId) || l(r.instance_id) || T.instanceId,
				logId: n.logId ?? T.logId
			}), ce(e, l(r.reason, "浏览器调试桥已断开"));
			let i;
			try {
				i = await t.service("start", {}, e);
			} catch (t) {
				return e.throwIfAborted(), ce(e, m(t).message);
			}
			e.throwIfAborted();
			let a = l(s(i.data).instance_id);
			if (!a) throw Error("调试桥未返回当前实例标识");
			D({
				instanceId: a,
				connected: !0,
				notice: "已连接当前浏览器实例，请选择要调试的插件。"
			}), await V(e);
		});
	}
	function ue() {
		if (p) return;
		p = !0, o.abort(), n.abort(), r.clear(), e.signal.removeEventListener("abort", ue);
		let s = AbortSignal.timeout(2e3), c = [...i].map((e) => {
			let n = a.get(e);
			return n ? Promise.resolve(n()) : t.call("session", {
				action: "close",
				session_id: e
			}, s);
		});
		return i.clear(), a.clear(), h(Promise.allSettled(c), s).then(() => void 0, () => void 0);
	}
	return e.signal.addEventListener("abort", ue, { once: !0 }), e.signal.aborted && ue(), {
		snapshot: E,
		subscribe(e) {
			return r.add(e), () => {
				r.delete(e);
			};
		},
		open: le,
		collapse() {
			D({ open: !1 });
		},
		cancel() {
			M(), D({
				busy: null,
				activityDetailState: T.activityDetail ? "ready" : T.activitySelectedId ? "failed" : "idle",
				notice: "已取消当前等待；已派发副作用结果未确认，不会自动重放。"
			});
		},
		select: (e) => ae([e]),
		selectMany: ae,
		activatePlugin: oe,
		checkConnection: se,
		refreshTargets: () => F("刷新目标目录", V),
		refreshActivity: (e) => T.busy ? Promise.resolve() : F("读取调试调用", (t) => z(e, t)),
		selectActivity: (e) => F("读取调试调用结果", async (t) => {
			if (!e.trim()) throw Error("请选择要查看的调试调用");
			let n = T.activityFollowing, r = qt(T.activity?.items ?? []);
			D({
				activitySelectedId: e,
				activityFollowing: !1,
				activityNewCount: 0,
				activityDetailState: "loading",
				activityDetail: T.activityDetail?.commandId === e ? T.activityDetail : null
			});
			try {
				let n = await R(e, t);
				t.throwIfAborted(), S = e, C = r;
				let i = T.activity;
				D({
					activityDetail: n,
					activityDetailState: "ready",
					...i ? { activity: Kt(i, {
						...i,
						items: [{
							...n,
							response: null
						}]
					}, n, e, !0) } : {},
					notice: n.response === null ? "该调用尚无可展示的最终回执。" : "已读取原调试调用回执；不会重新派发动作。"
				});
			} catch (e) {
				throw t.aborted || D({
					activityDetailState: "failed",
					activityFollowing: n
				}), e;
			}
		}, T.busy === "读取调试调用" || T.busy === "读取调试调用结果"),
		followLatestActivity: () => F("读取调试调用", async (e) => {
			S = null, C = 0, D({
				activityFollowing: !0,
				activityNewCount: 0
			}), await z(void 0, e);
		}, T.busy === "读取调试调用" || T.busy === "读取调试调用结果"),
		...Wt({
			snapshot: E,
			patch: D,
			run: F,
			tool: I
		}),
		async requestTargets(e, t = null) {
			e.length && (D({
				requested: {
					candidates: e,
					installationId: t
				},
				open: !0
			}), T.instanceId ? await F("带入市场目标", V, !0) : await le(), D({ notice: "已显示市场选中的插件，请确认后开始调试。" }));
		},
		clearRequested() {
			D({ requested: null });
		},
		reconnect: (e) => F("显式重新连接", async (n) => {
			if (!e) throw Error("重连将创建新浏览器实例，请先明确确认");
			let r = await t.service("reconnect", { input: { confirmed: e } }, n);
			n.throwIfAborted();
			let i = l(s(r.data).instance_id);
			if (!i || i === T.instanceId) throw Error("重连尚未返回不同的新实例，请核对桥状态");
			D({
				instanceId: i,
				connected: !0,
				stale: !!T.target,
				sessionState: "disconnected",
				notice: "新实例已建立；旧快照仍过期。请明确选择当前插件新代，会话与原动作不自动重放。"
			}), await V(n);
		}, !0),
		installation: () => F("查询安装与运行修订", async (e) => {
			let n = await t.service("installation", {}, e);
			e.throwIfAborted(), D({
				installation: n.data,
				logId: n.logId
			});
		}),
		logs: (e, n) => F("搜索服务器公共日志", async (r) => {
			let i = {
				order: "desc",
				...n ? { log_id: e.trim() } : { q: e.trim() }
			}, a = await t.service("logs", { input: i }, r);
			r.throwIfAborted(), D({
				logs: a.data,
				logId: a.logId,
				notice: s(a.data).limited === !0 ? "日志搜索已受限截断；结果不是完整日志。" : "已读取服务器公共日志。"
			});
		}),
		refreshInspection: () => F("检查目标", (e) => te(e, !1)),
		async close() {
			await F("关闭调试会话", async (e) => {
				await ie(e), D({
					open: !1,
					observers: [],
					sessionId: null,
					sessionState: "closed",
					stale: !!T.target,
					notice: "调试会话已关闭；业务插件与任务继续由原入口管理。"
				});
			}, !0);
		},
		setRoot(e) {
			T.roots.some((t) => t.id === e) && (M(), D({
				rootId: e,
				tree: null,
				trees: [],
				selectedNodeId: "",
				queries: null,
				busy: null
			}));
		},
		setNode(e) {
			T.tree?.nodes.some((t) => t.id === e) && D({ selectedNodeId: e });
		},
		tree: () => F("读取 UI 树", async (e) => {
			if (T.roots.length > 1 && !T.rootId) throw Error("请先明确选择挂载根");
			B(await I("ui_tree", T.rootId ? { root_id: T.rootId } : {}, e));
		}),
		nextTreePage: () => F("读取下一页节点", async (e) => {
			let t = T.tree, n = s(s(t?.raw).page);
			t && typeof n.nextOffset == "number" && B(await I("ui_tree", {
				root_id: T.rootId,
				snapshot_id: t.id,
				offset: n.nextOffset,
				limit: 500
			}, e), !0);
		}),
		overview: (e = 0) => F("读取公开挂载目录", async (t) => {
			D({
				overview: await I("ui_tree", {
					view: "overview",
					offset: e,
					limit: 100
				}, t),
				notice: "公开目录不代表页面已实例化；未挂载条目不生成 DOM 树。"
			});
		}),
		query: (e) => F("语义查询", async (t) => {
			let n = await I("ui_query", {
				root_id: T.rootId,
				query: e
			}, t);
			ee(n), D({
				queries: c(s(n).nodes).map((e) => l(s(e).id)),
				result: n,
				notice: l(s(n).reason, "语义查询已完成；不完整观测不能证明节点不存在。")
			});
		}),
		clearQuery() {
			D({ queries: null });
		},
		navigate: (e, t) => F("导航到公开路由", async (n) => {
			if (!t) throw Error("导航需要本次显式确认");
			let r = await I("ui_action", { action: {
				type: "navigate",
				path: e,
				confirmed: t
			} }, n);
			D({
				result: r,
				notice: l(s(r).reason, "已请求导航，未证明页面或业务完成。")
			});
		}),
		assertion: (e) => F("执行结构断言", async (t) => {
			let n = await I("ui_assert", {
				root_id: T.rootId,
				assertion: e
			}, t);
			D({
				result: n,
				notice: `断言 ${l(s(n).status, "结果未知")}：${l(s(n).reason)}`
			});
		}),
		diff: (e, t) => F("比较快照", async (n) => {
			let r = await I("ui_diff", {
				root_id: T.rootId,
				before_id: e,
				after_id: t
			}, n);
			D({
				result: r,
				notice: l(s(r).reason, "已比较选定挂载根的两个快照。")
			});
		}),
		action: (e, t, n, r, i) => F(e === "pick" ? "拾取节点（Esc 取消）" : "执行节点动作", async (a) => {
			if (e !== "pick" && !t) throw Error("请先选择当前快照中的节点");
			if (e !== "highlight" && e !== "pick" && (!r || !i)) throw Error("请分别确认本次动作和未知副作用；可能间接影响设备");
			let o = e === "pick" ? { type: e } : {
				type: e,
				confirmed: r,
				allowUnknownSideEffects: i
			};
			t && e !== "pick" && (o.target = {
				id: t.id,
				generation: t.generation,
				revision: t.revision
			}), e === "fill" && (o.value = n), e === "select" && (o.values = n.split("\n").filter(Boolean));
			let c = await I("ui_action", {
				...T.rootId && e !== "pick" ? { root_id: T.rootId } : {},
				action: o
			}, a);
			if (D({
				result: c,
				notice: l(s(c).reason, "已收到节点动作回执；业务结果仍需核对。")
			}), O(`节点动作 ${e}`, c, "info", T.logId), e === "pick") {
				let e = s(c), t = s(e.owner), n = s(e.target);
				if (e.status === "picked" && t.pluginId === T.target?.pluginId && String(t.generation) === T.target?.generation) {
					let t = l(e.root_id);
					t && D({ rootId: t }), B(await I("ui_tree", t ? { root_id: t } : {}, a)), !T.tree?.nodes.some((e) => e.id === n.id) && l(n.id) && ee(await I("ui_query", {
						root_id: T.rootId,
						query: {
							id: l(n.id),
							limit: 1
						}
					}, a)), T.tree?.nodes.some((e) => e.id === n.id) && D({ selectedNodeId: l(n.id) });
				} else e.source === "host-dom" ? D({
					selectedNodeId: "",
					notice: "已拾取宿主普通节点，仅展示只读身份；普通节点不能作为插件动作目标或插入槽位。"
				}) : e.status === "picked" && D({ notice: "拾取到其他插件，仅展示归属；请明确切换目标后再查看。" });
			}
		}),
		invoke: (e, t, n, r, i = !1) => F("试调用公开入口", async (a) => {
			let o = T.observers.find((t) => t.sessionId === e.ownerSession);
			if (!T.entries.includes(e) || !e.available || !o || !T.target || j(o.target) !== j(T.target)) throw Error("调用入口不在当前目标目录中");
			if (!n || !r) throw Error("试调用需要分别确认本次调用和未知副作用");
			let s = {
				kind: e.kind,
				id: e.id,
				input: t,
				confirmed: n,
				allow_unknown_side_effects: r
			};
			o.target.kind === "browser" && (s.include_result = i), e.version && (s.version = e.version);
			let c = await I("invoke", s, a, o.sessionId);
			D({
				result: c,
				notice: "已收到调用回执；已接受或已派发不代表原业务完成，请核对原任务。"
			}), O(`试调用 ${e.id}`, c, "info", T.logId, o);
		}),
		reload: (e) => F("重载选定插件", async (t) => {
			let n = T.target;
			if (!n || !e) throw Error("请明确确认当前插件 ID 和代次后重载");
			let r = await I("reload", { confirmed: !0 }, t);
			D({ result: r }), O("插件重载", r, "info", T.logId), await V(t);
			let i = T.targets.find((e) => e.kind === n.kind && e.instanceId === n.instanceId && e.pluginId === n.pluginId);
			D({
				stale: !0,
				sessionState: "target_changed",
				notice: i?.generation && i.generation !== n.generation ? `已核到新代 ${i.generation}；请明确选择新代后继续观测，不重放原动作。` : "尚未核到不同的新代；请刷新目标目录检查结果，不自动重载或重放。"
			});
		}, !1, P()),
		events: () => F("读取下一页事件", async (e) => {
			if (!T.sessionId) throw Error("请先选择调试会话；断线时可查看已缓存历史");
			let n = await Promise.all(T.observers.map(async (n) => {
				let { target: r, sessionId: i, eventCursor: a = 0 } = n, o = await t.call("events", {
					session_id: i,
					after: a,
					limit: 100
				}, e), f = s(o.data), p = c(f.events).map((e) => {
					let t = s(e), n = l(t.command_state) || l(t.session_state);
					return {
						key: `${i}:${u(t.sequence)}`,
						sequence: u(t.sequence),
						target: r,
						sessionId: i,
						level: /failed|unconfirmed|disconnected/.test(n) ? "error" : "info",
						label: `${l(t.kind)} ${n}`.trim(),
						logId: l(t.log_id) || o.logId,
						raw: d(e)
					};
				});
				return {
					observer: {
						...n,
						eventCursor: u(f.next_after, a)
					},
					rows: p,
					page: f,
					logId: o.logId
				};
			}));
			e.throwIfAborted();
			let r = n.flatMap((e) => e.rows).sort((e, t) => e.sequence - t.sequence), i = [...new Map([...T.events, ...r].map((e) => [e.key, e])).values()].slice(-500), a = n.some((e) => e.page.gap === !0), o = n.find((e) => e.observer.sessionId === T.sessionId);
			D({
				events: i,
				observers: n.map((e) => e.observer),
				cursor: o?.observer.eventCursor ?? 0,
				eventGap: a,
				droppedEvents: n.reduce((e, t) => e + u(t.page.dropped_events), 0),
				logId: o?.logId ?? null,
				notice: a ? "事件游标存在缺口；请保留截断提示，不据此推断没有发生事件。" : "事件分页已更新。"
			});
		}),
		report: (e = !1, t = "json") => F("汇总调试报告", async (n) => {
			let r = await I("report", { export: e ? t : "none" }, n);
			D({
				report: r,
				notice: s(r).artifact ? "宿主已返回报告产物；可通过公开产物入口下载。" : "已汇总内存证据，可下载本地 JSON / Markdown；不是完整生产验收。"
			});
		}),
		reportNext: () => F("读取报告快照续页", async (e) => {
			let t = s(T.report), n = Ot(T.report);
			if (!n) throw Error("报告没有可读取的快照续页");
			let r = s(await I("ui_tree", {
				root_id: n.rootId,
				snapshot_id: n.snapshotId,
				offset: n.offset,
				limit: 500
			}, e));
			if (!b(r.tree)) throw Error("报告快照续页未返回有效结构树");
			D({
				report: d({
					...t,
					ui_snapshot_pages: [...c(t.ui_snapshot_pages), r]
				}),
				notice: "已读取指定快照续页；报告仍保留分页与不完整观测说明。"
			});
		}),
		dispose: ue
	};
}
//#endregion
//#region examples/browser-debugger/src/index.tsx
var Zt = {
	id: "deviceforge_debugger",
	version: "0.1.2",
	apiVersion: 2,
	panels: [],
	contributions: { components: [{
		id: "deviceforge_debugger.floating",
		title: "DeviceForge 调试器",
		slot: "developer.tools",
		mode: "append",
		async mount(e, t) {
			let r = e.ownerDocument.location?.hostname;
			if (!r || !([
				"localhost",
				"[::1]",
				"[::ffff:7f00:1]"
			].includes(r) || /^127(?:\.\d{1,3}){3}$/.test(r))) return () => {};
			let a = e.ownerDocument.createElement("div");
			a.setAttribute("data-deviceforge-debugger", ""), a.setAttribute("data-deviceforge-debugger-internal", ""), e.append(a);
			let o = Xt(t), u = n(a);
			u.render(/* @__PURE__ */ i(Ht, {
				controller: o,
				context: t
			}));
			let d = t.extensions?.subscribeEvent("host.debugger.target_requested", (e) => {
				let t = s(e.data), n = (Array.isArray(t.candidates) ? c(t.candidates) : [t]).map((e) => ({
					kind: l(s(e).target_kind),
					pluginId: l(s(e).plugin_id)
				})).filter((e) => (e.kind === "browser" || e.kind === "server") && e.pluginId);
				o.requestTargets(n, l(t.installation_id) || null);
			}), f = !1, p = t.onDispose(async () => {
				f || (f = !0, d?.(), u.unmount(), a.remove(), await o.dispose());
			});
			return async () => {
				await p();
			};
		}
	}] }
};
//#endregion
export { Zt as default };

//# sourceMappingURL=index.js.map