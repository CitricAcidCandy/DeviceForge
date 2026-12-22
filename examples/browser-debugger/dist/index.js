import * as e from "react";
import { createRoot as t } from "react-dom/client";
import { Fragment as n, jsx as r, jsxs as i } from "react/jsx-runtime";
//#region ../examples/browser-debugger/src/protocol.ts
function a(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
function o(e) {
	return a(e) ? e : {};
}
function s(e) {
	return Array.isArray(e) ? e : [];
}
function c(e, t = "") {
	return typeof e == "string" ? e : t;
}
function l(e, t = 0) {
	return typeof e == "number" && Number.isFinite(e) ? e : t;
}
function u(e, t = 0) {
	if (t > 48) throw Error("JSON 嵌套超过 48 层");
	if (e === null || typeof e == "string" || typeof e == "boolean" || typeof e == "number" && Number.isFinite(e)) return e;
	if (Array.isArray(e)) return e.map((e) => u(e, t + 1));
	if (a(e)) return Object.fromEntries(Object.entries(e).map(([e, n]) => [e, u(n, t + 1)]));
	throw Error("参数必须是有限 JSON");
}
function d(e) {
	if (new TextEncoder().encode(e).length > 131072) throw Error("JSON 输入不能超过 128 KiB");
	return u(JSON.parse(e));
}
var f = class extends Error {
	code;
	logId;
	unconfirmed;
	constructor(e, t, n = null, r = !1) {
		super(e), this.name = "DebuggerFailure", this.code = t, this.logId = n, this.unconfirmed = r;
	}
};
function p(e) {
	if (e instanceof f) return e;
	let t = o(e);
	return new f(e instanceof Error ? e.message : "调试请求失败", c(t.code, "debugger_failed"), c(t.logId) || null, /unconfirmed|timeout|cancel/i.test(c(t.code)));
}
function m(e, t) {
	return new Promise((n, r) => {
		let i = () => r(new f("等待已取消或到期；已派发动作的结果需要核对，不会自动重放", "debugger_wait_unconfirmed", null, !0));
		t.aborted ? (e.catch(() => void 0), i()) : (t.addEventListener("abort", i, { once: !0 }), e.then(n, r).finally(() => t.removeEventListener("abort", i)));
	});
}
var h = (e) => JSON.stringify([
	e.kind,
	e.instanceId,
	e.pluginId,
	e.generation
]);
function g(e) {
	return {
		target_kind: e.kind,
		instance_id: e.instanceId,
		plugin_id: e.pluginId,
		generation: e.generation,
		version: e.version
	};
}
function _(e, t = null) {
	let n = o(e), r = c(n.plugin_id);
	return r ? {
		kind: n.target_kind === "server" ? "server" : "browser",
		instanceId: c(n.instance_id) || t,
		pluginId: r,
		...c(n.name) && { name: c(n.name) },
		generation: c(n.generation) || null,
		version: c(n.version) || null
	} : null;
}
function v(e) {
	let t = o(e), n = [];
	for (let e of s(t.browser_targets)) {
		let t = _(e);
		t && n.push(t);
	}
	for (let e of s(t.browser_instances)) {
		let t = o(e);
		for (let e of s(t.plugins)) {
			let r = _(e, c(t.instance_id) || null);
			r && n.push(r);
		}
	}
	for (let e of s(t.server_plugins)) {
		let t = o(e), r = c(t.id), i = c(o(t.metadata).name) || c(t.name);
		r && n.push({
			kind: "server",
			instanceId: null,
			pluginId: r,
			...i && { name: i },
			generation: c(t.generation) || null,
			version: c(t.version) || null
		});
	}
	return [...new Map(n.map((e) => [h(e), e])).values()];
}
function y(e) {
	let t = o(e);
	if (!c(t.id) || !Array.isArray(t.nodes)) return null;
	let n = [];
	for (let e of t.nodes) {
		let t = o(e);
		if (!c(t.id) || !Number.isSafeInteger(t.generation) || !Number.isSafeInteger(t.revision)) throw Error("UI 节点缺少有效的标识、代次或修订");
		let r = u(t);
		if (!b(r)) throw Error("UI 节点不是对象");
		n.push({
			id: c(t.id),
			generation: l(t.generation),
			revision: l(t.revision),
			parentId: c(t.parentId) || null,
			name: c(t.name),
			role: c(t.role),
			raw: r
		});
	}
	return {
		id: c(t.id),
		observedAt: l(t.observedAt),
		nodes: n,
		raw: u(t)
	};
}
function b(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
function x(e) {
	let t = o(e), n = c(t.id), r = c(t.tool);
	return !n || !r ? null : {
		id: n,
		tool: r,
		label: c(t.label) || null
	};
}
function S(e) {
	let t = o(e), n = c(t.command_id), r = c(t.tool);
	if (!n || !r || !Number.isSafeInteger(t.sequence)) return null;
	let i = s(t.steps).map(x).filter((e) => e !== null);
	return {
		sequence: Number(t.sequence),
		commandId: n,
		tool: r,
		state: c(t.state, "unknown"),
		steps: i,
		response: t.response === null || t.response === void 0 ? null : u(t.response)
	};
}
function C(e, t) {
	let n = o(e), r = _(n.target);
	if (!r || t && h(r) !== h(t)) throw Error("调试调用回执不属于当前明确目标");
	return {
		target: r,
		items: s(n.items).map(S).filter((e) => e !== null),
		nextBefore: n.next_before === null || n.next_before === void 0 ? null : l(n.next_before),
		gap: n.gap === !0,
		retainedOnly: n.retained_only === !0,
		...c(n.unavailable) ? { unavailable: c(n.unavailable) } : {}
	};
}
function w(e) {
	return e === "immediate" || e === "next_invocation" || e === "reload" ? e : null;
}
function T(e) {
	return e === "memory" || e === "persistent" ? e : null;
}
function E(e) {
	return s(o(e).sources).map((e) => {
		let t = o(e), n = c(t.id), r = c(t.label, n);
		return n ? {
			id: n,
			label: r,
			schema: u(t.schema ?? null),
			schemaComplete: t.schema_complete !== !1,
			omittedSchemaPaths: s(t.omitted_schema_paths).map((e) => c(e)).filter(Boolean),
			writable: t.writable === !0,
			persistence: T(t.persistence),
			applyPolicy: w(t.apply_policy)
		} : null;
	}).filter((e) => e !== null);
}
function D(e, t) {
	let n = o(e), r = c(n.revision), i = c(n.source_id, t);
	return !r || !i || n.value === void 0 ? null : {
		sourceId: i,
		revision: r,
		value: u(n.value),
		writable: n.writable === !0,
		applyPolicy: w(n.apply_policy),
		runtimeApplied: n.runtime_applied === "declared" || n.runtime_applied === "pending" ? n.runtime_applied : null
	};
}
function O(e) {
	let t = o(e), n = o(t.catalog), r = [];
	for (let e of s(n.commands)) {
		let t = c(o(e).id);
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
	for (let e of [...s(n.services), ...s(t.services)]) {
		let t = o(e), n = o(t.service), i = o(t.contract), a = c(t.id) || c(n.id), s = c(t.version) || c(n.version);
		a && s && r.push({
			key: `service:${a}:${s}`,
			kind: "service",
			id: a,
			version: s,
			schema: u(t.inputSchema ?? i.input_schema ?? i.inputSchema ?? null),
			available: t.available !== !1,
			reason: c(t.reason)
		});
	}
	for (let e of s(t.operations)) {
		let t = o(e), n = c(t.id);
		n && r.push({
			key: `operation:${n}`,
			kind: "operation",
			id: n,
			version: null,
			schema: u(t.input_schema ?? null),
			available: !0,
			reason: "服务器操作沿原任务入口执行，返回原任务 ID"
		});
	}
	return r;
}
function k(e) {
	async function t(t, n, r, i = 15e3) {
		let a = e.extensions;
		if (!a) throw new f("宿主未提供公开扩展服务，请升级宿主", "service_unavailable");
		let o = AbortSignal.any([
			e.signal,
			r,
			AbortSignal.timeout(i)
		]);
		o.throwIfAborted();
		let s = await m(a.callService("host.debugger", "1", {
			action: t,
			...n
		}, o), o);
		return o.throwIfAborted(), s;
	}
	async function n(e, n, r, i = 15e3) {
		let a = await t("call", {
			name: `deviceforge.debug_${e}`,
			input: n
		}, r, i), s = o(a.data);
		if (typeof s.state == "string" && s.state.endsWith("_unconfirmed")) throw new f(c(o(o(s.response).error).message, "命令等待结束，真实结果未确认；请查询目标状态，不会自动重试"), c(o(o(s.response).error).code, s.state), a.logId, !0);
		if (typeof s.command_id == "string") {
			let e = c(s.state);
			if (e !== "succeeded") {
				let t = o(o(s.response).error);
				throw new f(c(t.message, `命令状态：${e || "未知"}；没有确认成功，不会自动重试`), c(t.code, e || "result_unconfirmed"), a.logId, e !== "failed");
			}
			if (s.response === void 0) throw new f("成功回执缺少 response", "invalid_receipt", a.logId);
			return {
				data: u(s.response),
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
//#region ../examples/browser-debugger/src/plugin-groups.ts
function A(e) {
	return e.installationId ? "installation:" + e.installationId : "component:" + e.kind + ":" + e.pluginId;
}
var j = (e) => e.name || "未命名插件";
function M(e, t, n) {
	let r = /* @__PURE__ */ new Map();
	for (let e of t) {
		let t = o(e), n = c(t.id);
		if (n) for (let e of s(t.components)) {
			let i = o(e), a = c(i.kind) + ":" + c(i.id);
			r.has(a) && r.get(a)?.id !== n ? r.set(a, null) : r.set(a, {
				id: n,
				name: c(t.name),
				version: c(t.version)
			});
		}
	}
	let i = new Map(n.map((e) => [c(o(e).id), c(o(e).title)])), a = /* @__PURE__ */ new Map();
	for (let t of e) {
		let e = t.kind + ":" + t.pluginId, n = r.get(e), o = [
			n?.name,
			t.kind === "browser" ? i.get(t.pluginId) : "",
			t.name
		].find((e) => e?.trim() && e !== t.pluginId && e !== n?.id), s = n ? "installation:" + n.id : e;
		o && !a.has(s) && a.set(s, o);
	}
	let l = 0;
	return e.map((e) => {
		let t = e.kind + ":" + e.pluginId, n = r.get(t), i = n ? "installation:" + n.id : t;
		return a.has(i) || a.set(i, "未命名插件 " + ++l), {
			...e,
			name: a.get(i),
			...n && {
				installationId: n.id,
				installationVersion: n.version
			}
		};
	});
}
function N(e, t) {
	let n = /* @__PURE__ */ new Map();
	for (let t of e) {
		let e = A(t), r = n.get(e) ?? [];
		r.push(t), n.set(e, r);
	}
	return [...n].map(([e, n]) => {
		let r = n[0], i = [...new Set(n.flatMap((e) => e.instanceId ? [e.instanceId] : []))], a = t && i.includes(t) ? t : i.length === 1 ? i[0] : null;
		function o(e) {
			return n.filter((t) => !t.instanceId || t.instanceId === e).sort((e, t) => Number(e.kind === "server") - Number(t.kind === "server"));
		}
		return {
			key: e,
			name: j(r),
			version: r.installationVersion || r.version,
			components: n,
			windows: i,
			preferred: a,
			members: o
		};
	});
}
function P(e) {
	return JSON.stringify(e.map(h).sort());
}
//#endregion
//#region src/components/StudioControls/index.tsx
var F = {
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
function I({ name: e, size: t = 15 }) {
	return /* @__PURE__ */ r("svg", {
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
		children: /* @__PURE__ */ r("path", { d: F[e] })
	});
}
var L = {
	blue: "bg-[var(--studio-tag-blue-bg,#e6f2fc)] text-[color:var(--studio-tag-blue-ink,#235c86)]",
	violet: "bg-[var(--studio-tag-violet-bg,#f0ebfa)] text-[color:var(--studio-tag-violet-ink,#66409b)]",
	neutral: "bg-[var(--muted)] text-[color:var(--text-muted)]"
};
function R({ children: e, tone: t = "neutral", icon: n }) {
	return /* @__PURE__ */ i("span", {
		"data-slot": "studio-tag",
		className: `${L[t]} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[2px] px-1.5 py-px text-[11px] font-medium leading-[18px]`,
		children: [n, e]
	});
}
var z = {
	neutral: "text-[color:var(--text-muted)]",
	success: "text-[color:var(--success)]",
	warning: "text-[color:var(--warning)]",
	error: "text-[color:var(--destructive)]"
};
function B({ children: e, tone: t }) {
	return /* @__PURE__ */ i("span", {
		"data-slot": "studio-status",
		className: `${z[t]} inline-flex shrink-0 items-center gap-1.5 text-xs font-medium`,
		children: [/* @__PURE__ */ r("span", {
			"aria-hidden": "true",
			className: "size-1.5 rounded-full bg-current"
		}), e]
	});
}
function ee({ children: e, className: t = "", ...n }) {
	return /* @__PURE__ */ r("button", {
		type: "button",
		...n,
		"data-slot": "studio-tab",
		"data-label": typeof e == "string" ? e : void 0,
		className: `relative isolate inline-grid before:invisible before:col-start-1 before:row-start-1 before:text-xl before:font-bold before:content-[attr(data-label)] h-9 shrink-0 place-items-center whitespace-nowrap text-[color:var(--studio-legend)] hover:text-[color:var(--studio-black)] ${t}`,
		children: /* @__PURE__ */ r("span", {
			className: `${n["aria-pressed"] === !0 ? "relative text-xl font-bold text-[color:var(--studio-black)] before:absolute before:inset-x-0 before:bottom-1.5 before:-z-10 before:h-2 before:bg-[var(--studio-lime)]" : "text-[15px] font-medium"} col-start-1 row-start-1 leading-9`,
			children: e
		})
	});
}
var te = [
	"relative inline-flex h-8 flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-none border-0 px-4 py-0 text-[13px] font-semibold",
	"first:pl-3 last:pr-3 [&:not(:first-child)]:-ml-2",
	"first:[clip-path:polygon(0_0,100%_0,calc(100%_-_11px)_100%,0_100%)]",
	"[&:not(:first-child):not(:last-child)]:[clip-path:polygon(11px_0,100%_0,calc(100%_-_11px)_100%,0_100%)]",
	"last:[clip-path:polygon(11px_0,100%_0,100%_100%,0_100%)] only:[clip-path:none]",
	"bg-[var(--studio-action-soft)] text-[color:var(--studio-black)] hover:bg-[var(--studio-selected)]",
	"data-[state=active]:bg-[var(--studio-black)] data-[state=active]:text-[color:var(--studio-white)]",
	"focus-visible:ring-0 focus-visible:after:absolute focus-visible:after:inset-x-4 focus-visible:after:bottom-0.5 focus-visible:after:h-0.5 focus-visible:after:bg-current"
].join(" ");
function V({ children: e, active: t }) {
	return /* @__PURE__ */ r("span", {
		className: `${t ? "bg-white/15" : "bg-[var(--studio-white)]"} min-w-5 rounded-[2px] px-1 text-center font-mono text-xs font-medium leading-[18px] tabular-nums`,
		children: e
	});
}
function ne({ label: e, options: t, value: n, onChange: a, roomy: o = !1 }) {
	return /* @__PURE__ */ r("div", {
		role: "group",
		"aria-label": e,
		className: o ? "flex w-full max-w-[310px] overflow-x-auto" : "inline-flex max-w-full overflow-x-auto",
		children: t.map((e) => /* @__PURE__ */ i("button", {
			type: "button",
			"aria-pressed": n === e.value,
			"data-state": n === e.value ? "active" : "inactive",
			className: `${te} ${o ? "grow! basis-0! min-w-max" : ""}`,
			onClick: () => a(e.value),
			children: [e.label, e.count !== void 0 && /* @__PURE__ */ r(V, {
				active: n === e.value,
				children: e.count
			})]
		}, e.value))
	});
}
function H({ className: e = "", ...t }) {
	return /* @__PURE__ */ i("label", {
		className: `flex min-h-9 min-w-0 items-center gap-2 rounded-lg bg-[var(--surface-chrome)] px-3 text-[color:var(--text-muted)] focus-within:ring-2 focus-within:ring-[var(--ring)] ${e}`,
		children: [/* @__PURE__ */ r(I, {
			name: "search",
			size: 16
		}), /* @__PURE__ */ r("input", {
			type: "search",
			...t,
			className: "min-w-0 flex-1 bg-transparent py-1.5 text-[13px] text-[color:var(--foreground)] placeholder:text-[color:var(--text-muted)]"
		})]
	});
}
function re({ children: e, className: t = "", ...n }) {
	return /* @__PURE__ */ r("button", {
		type: "button",
		...n,
		className: `inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[var(--studio-black)] px-4 py-2 text-sm font-semibold text-[color:var(--studio-white)] hover:bg-[var(--studio-navigation)] disabled:cursor-not-allowed disabled:opacity-50 ${t}`,
		children: e
	});
}
//#endregion
//#region ../examples/browser-debugger/src/geometry.ts
var U = (e, t, n) => Math.max(t, Math.min(e, Math.max(t, n)));
function W(e, t) {
	let n = Math.min(16, t.width / 20, t.height / 20), r = U(e.width, Math.min(640, t.width - n * 2), t.width - n * 2), i = U(e.height, Math.min(420, t.height - n * 2), t.height - n * 2);
	return {
		width: r,
		height: i,
		x: U(e.x, n, t.width - n - r),
		y: U(e.y, n, t.height - n - i)
	};
}
function ie(e) {
	return W({
		x: e.width >= 1280 ? (e.width - 1200) / 2 : 16,
		y: e.width >= 1280 ? 48 : 40,
		width: e.width >= 1280 ? 1200 : e.width - 32,
		height: e.width >= 1280 ? 704 : 688
	}, e);
}
function ae(e, t) {
	let n = W(e, t), r = Math.min(16, t.width / 20, t.height / 20), i = t.width - n.x - n.width, a = t.height - n.y - n.height;
	return {
		...n,
		x: n.x <= 24 && n.x <= i ? r : i <= 24 ? t.width - r - n.width : n.x,
		y: n.y <= 24 && n.y <= a ? r : a <= 24 ? t.height - r - n.height : n.y
	};
}
function oe(e, t, n, r) {
	let i = n ? 32 : 8;
	return W({
		...e,
		width: e.width + (t === "ArrowRight" ? i : t === "ArrowLeft" ? -i : 0),
		height: e.height + (t === "ArrowDown" ? i : t === "ArrowUp" ? -i : 0)
	}, r);
}
function G(e, t, n, r, i = []) {
	let a = Math.min(16, n.width / 20), o = Math.max(a, Math.min(40, n.height / 5)), s = {
		x: r ? e + 24 < n.width / 2 ? a : Math.max(a, n.width - 48 - a) : U(e, a, n.width - 48 - a),
		y: U(t, a, n.height - 48 - o)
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
//#region ../examples/browser-debugger/src/ball-obstacles.ts
var se = "[data-deviceforge-debugger]", ce = "button,input:not([type=\"hidden\"]),select,textarea,a[href],summary,[role=\"button\"],[role=\"tab\"],[role=\"checkbox\"],[role=\"switch\"],[role=\"combobox\"],[contenteditable=\"true\"]", le = "p,h1,h2,h3,h4,h5,h6,[role=\"heading\"],dt,dd,label,output,th,td,pre";
function ue(e, t) {
	let n = e.defaultView;
	if (!n) return [];
	let r = [];
	for (let i of e.querySelectorAll(`${ce},${le}`)) {
		if (i.closest(`${se},[hidden],[inert],[aria-hidden="true"]`) || i.matches("pre") && i.closest("details:not([open])") || !i.matches(ce) && !i.textContent?.trim()) continue;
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
function de(e, t) {
	let n = e.defaultView;
	if (!n) return () => {};
	let r = null, i = !1, a = () => {
		i || r !== null || (r = n.requestAnimationFrame(() => {
			r = null, i || t();
		}));
	}, o = new n.MutationObserver((e) => {
		e.some((e) => !(e.target instanceof n.Element ? e.target : e.target.parentElement)?.closest(se)) && a();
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
//#region ../examples/browser-debugger/src/style.ts
var fe = "/*! tailwindcss v4.3.3 | MIT License | https://tailwindcss.com */\n@layer properties;\n@scope ([data-deviceforge-debugger]) {\n  .collapse {\n    visibility: collapse;\n  }\n  .visible {\n    visibility: visible;\n  }\n  .sr-only {\n    position: absolute;\n    width: 1px;\n    height: 1px;\n    padding: 0;\n    margin: -1px;\n    overflow: hidden;\n    clip-path: inset(50%);\n    white-space: nowrap;\n    border-width: 0;\n  }\n  .absolute {\n    position: absolute;\n  }\n  .fixed {\n    position: fixed;\n  }\n  .relative {\n    position: relative;\n  }\n  .sticky {\n    position: sticky;\n  }\n  .top-0 {\n    top: 0px;\n  }\n  .top-\\[var\\(--df-y\\)\\] {\n    top: var(--df-y);\n  }\n  .right-0 {\n    right: 0px;\n  }\n  .bottom-0 {\n    bottom: 0px;\n  }\n  .bottom-6 {\n    bottom: calc(0.25rem * 6);\n  }\n  .left-0 {\n    left: 0px;\n  }\n  .left-1\\/2 {\n    left: calc(1 / 2 * 100%);\n  }\n  .left-\\[var\\(--df-x\\)\\] {\n    left: var(--df-x);\n  }\n  .isolate {\n    isolation: isolate;\n  }\n  .z-\\[2147483000\\] {\n    z-index: 2147483000;\n  }\n  .z-\\[2147483001\\] {\n    z-index: 2147483001;\n  }\n  .order-last {\n    order: 9999;\n  }\n  .col-start-1 {\n    grid-column-start: 1;\n  }\n  .row-start-1 {\n    grid-row-start: 1;\n  }\n  .container {\n    width: 100%;\n    @media (width >= 40rem) {\n      max-width: 40rem;\n    }\n    @media (width >= 48rem) {\n      max-width: 48rem;\n    }\n    @media (width >= 64rem) {\n      max-width: 64rem;\n    }\n    @media (width >= 80rem) {\n      max-width: 80rem;\n    }\n    @media (width >= 96rem) {\n      max-width: 96rem;\n    }\n  }\n  .mx-4 {\n    margin-inline: calc(0.25rem * 4);\n  }\n  .my-2 {\n    margin-block: calc(0.25rem * 2);\n  }\n  .mt-0\\.5 {\n    margin-top: calc(0.25rem * 0.5);\n  }\n  .mt-1 {\n    margin-top: 0.25rem;\n  }\n  .mt-2 {\n    margin-top: calc(0.25rem * 2);\n  }\n  .mt-3 {\n    margin-top: calc(0.25rem * 3);\n  }\n  .mt-4 {\n    margin-top: calc(0.25rem * 4);\n  }\n  .mr-2 {\n    margin-right: calc(0.25rem * 2);\n  }\n  .mr-auto {\n    margin-right: auto;\n  }\n  .mb-3 {\n    margin-bottom: calc(0.25rem * 3);\n  }\n  .mb-4 {\n    margin-bottom: calc(0.25rem * 4);\n  }\n  .ml-auto {\n    margin-left: auto;\n  }\n  .block {\n    display: block;\n  }\n  .flex {\n    display: flex;\n  }\n  .grid {\n    display: grid;\n  }\n  .hidden {\n    display: none;\n  }\n  .inline-flex {\n    display: inline-flex;\n  }\n  .inline-grid {\n    display: inline-grid;\n  }\n  .table {\n    display: table;\n  }\n  .size-1\\.5 {\n    width: calc(0.25rem * 1.5);\n    height: calc(0.25rem * 1.5);\n  }\n  .size-2 {\n    width: calc(0.25rem * 2);\n    height: calc(0.25rem * 2);\n  }\n  .size-4 {\n    width: calc(0.25rem * 4);\n    height: calc(0.25rem * 4);\n  }\n  .size-6 {\n    width: calc(0.25rem * 6);\n    height: calc(0.25rem * 6);\n  }\n  .size-7 {\n    width: calc(0.25rem * 7);\n    height: calc(0.25rem * 7);\n  }\n  .size-8 {\n    width: calc(0.25rem * 8);\n    height: calc(0.25rem * 8);\n  }\n  .size-12 {\n    width: calc(0.25rem * 12);\n    height: calc(0.25rem * 12);\n  }\n  .size-px {\n    width: 1px;\n    height: 1px;\n  }\n  .h-8 {\n    height: calc(0.25rem * 8);\n  }\n  .h-9 {\n    height: calc(0.25rem * 9);\n  }\n  .h-\\[var\\(--df-height\\)\\] {\n    height: var(--df-height);\n  }\n  .max-h-24 {\n    max-height: calc(0.25rem * 24);\n  }\n  .max-h-28 {\n    max-height: calc(0.25rem * 28);\n  }\n  .max-h-64 {\n    max-height: calc(0.25rem * 64);\n  }\n  .max-h-72 {\n    max-height: calc(0.25rem * 72);\n  }\n  .max-h-80 {\n    max-height: calc(0.25rem * 80);\n  }\n  .max-h-\\[45\\%\\] {\n    max-height: 45%;\n  }\n  .min-h-0 {\n    min-height: 0px;\n  }\n  .min-h-8 {\n    min-height: calc(0.25rem * 8);\n  }\n  .min-h-9 {\n    min-height: calc(0.25rem * 9);\n  }\n  .min-h-11 {\n    min-height: calc(0.25rem * 11);\n  }\n  .min-h-12 {\n    min-height: calc(0.25rem * 12);\n  }\n  .min-h-20 {\n    min-height: calc(0.25rem * 20);\n  }\n  .min-h-24 {\n    min-height: calc(0.25rem * 24);\n  }\n  .min-h-28 {\n    min-height: calc(0.25rem * 28);\n  }\n  .min-h-40 {\n    min-height: calc(0.25rem * 40);\n  }\n  .min-h-44 {\n    min-height: calc(0.25rem * 44);\n  }\n  .min-h-64 {\n    min-height: calc(0.25rem * 64);\n  }\n  .min-h-80 {\n    min-height: calc(0.25rem * 80);\n  }\n  .min-h-\\[60px\\] {\n    min-height: 60px;\n  }\n  .min-h-\\[65px\\] {\n    min-height: 65px;\n  }\n  .min-h-\\[70px\\] {\n    min-height: 70px;\n  }\n  .w-\\[32\\%\\] {\n    width: 32%;\n  }\n  .w-\\[124px\\] {\n    width: 124px;\n  }\n  .w-\\[var\\(--df-width\\)\\] {\n    width: var(--df-width);\n  }\n  .w-full {\n    width: 100%;\n  }\n  .max-w-24 {\n    max-width: calc(0.25rem * 24);\n  }\n  .max-w-\\[42\\%\\] {\n    max-width: 42%;\n  }\n  .max-w-\\[45\\%\\] {\n    max-width: 45%;\n  }\n  .max-w-\\[310px\\] {\n    max-width: 310px;\n  }\n  .max-w-full {\n    max-width: 100%;\n  }\n  .max-w-xl {\n    max-width: 36rem;\n  }\n  .min-w-0 {\n    min-width: 0px;\n  }\n  .min-w-5 {\n    min-width: calc(0.25rem * 5);\n  }\n  .min-w-9 {\n    min-width: calc(0.25rem * 9);\n  }\n  .min-w-32 {\n    min-width: calc(0.25rem * 32);\n  }\n  .min-w-40 {\n    min-width: calc(0.25rem * 40);\n  }\n  .min-w-max {\n    min-width: max-content;\n  }\n  .flex-1 {\n    flex: 1;\n  }\n  .flex-none {\n    flex: none;\n  }\n  .shrink-0 {\n    flex-shrink: 0;\n  }\n  .grow\\! {\n    flex-grow: 1 !important;\n  }\n  .basis-0\\! {\n    flex-basis: 0px !important;\n  }\n  .-translate-x-1\\/2 {\n    --tw-translate-x: calc(calc(1 / 2 * 100%) * -1);\n    translate: var(--tw-translate-x) var(--tw-translate-y);\n  }\n  .cursor-pointer {\n    cursor: pointer;\n  }\n  .cursor-se-resize {\n    cursor: se-resize;\n  }\n  .touch-none {\n    touch-action: none;\n  }\n  .resize {\n    resize: both;\n  }\n  .list-inside {\n    list-style-position: inside;\n  }\n  .list-disc {\n    list-style-type: disc;\n  }\n  .grid-cols-1 {\n    grid-template-columns: repeat(1, minmax(0, 1fr));\n  }\n  .grid-cols-2 {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n  .grid-cols-\\[100px_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: 100px minmax(0,1fr);\n  }\n  .grid-cols-\\[224px_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: 224px minmax(0,1fr);\n  }\n  .grid-cols-\\[minmax\\(0\\,1\\.4fr\\)_minmax\\(230px\\,1fr\\)\\] {\n    grid-template-columns: minmax(0,1.4fr) minmax(230px,1fr);\n  }\n  .grid-cols-\\[minmax\\(190px\\,28\\%\\)_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: minmax(190px,28%) minmax(0,1fr);\n  }\n  .grid-cols-\\[minmax\\(448px\\,39\\%\\)_minmax\\(0\\,1fr\\)\\] {\n    grid-template-columns: minmax(448px,39%) minmax(0,1fr);\n  }\n  .flex-col {\n    flex-direction: column;\n  }\n  .flex-wrap {\n    flex-wrap: wrap;\n  }\n  .place-items-center {\n    place-items: center;\n  }\n  .items-center {\n    align-items: center;\n  }\n  .items-start {\n    align-items: flex-start;\n  }\n  .items-stretch {\n    align-items: stretch;\n  }\n  .justify-center {\n    justify-content: center;\n  }\n  .gap-1 {\n    gap: 0.25rem;\n  }\n  .gap-1\\.5 {\n    gap: calc(0.25rem * 1.5);\n  }\n  .gap-2 {\n    gap: calc(0.25rem * 2);\n  }\n  .gap-2\\.5 {\n    gap: calc(0.25rem * 2.5);\n  }\n  .gap-3 {\n    gap: calc(0.25rem * 3);\n  }\n  .gap-3\\.5 {\n    gap: calc(0.25rem * 3.5);\n  }\n  .gap-4 {\n    gap: calc(0.25rem * 4);\n  }\n  .gap-5 {\n    gap: calc(0.25rem * 5);\n  }\n  .gap-6 {\n    gap: calc(0.25rem * 6);\n  }\n  .space-y-1 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(0.25rem * var(--tw-space-y-reverse));\n      margin-block-end: calc(0.25rem * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-2 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 2) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 2) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-3 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 3) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 3) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-4 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 4) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 4) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .space-y-5 {\n    :where(& > :not(:last-child)) {\n      --tw-space-y-reverse: 0;\n      margin-block-start: calc(calc(0.25rem * 5) * var(--tw-space-y-reverse));\n      margin-block-end: calc(calc(0.25rem * 5) * calc(1 - var(--tw-space-y-reverse)));\n    }\n  }\n  .gap-x-3 {\n    column-gap: calc(0.25rem * 3);\n  }\n  .gap-x-4 {\n    column-gap: calc(0.25rem * 4);\n  }\n  .gap-y-1 {\n    row-gap: 0.25rem;\n  }\n  .gap-y-3\\.5 {\n    row-gap: calc(0.25rem * 3.5);\n  }\n  .truncate {\n    overflow: hidden;\n    text-overflow: ellipsis;\n    white-space: nowrap;\n  }\n  .overflow-auto {\n    overflow: auto;\n  }\n  .overflow-hidden {\n    overflow: hidden;\n  }\n  .overflow-x-auto {\n    overflow-x: auto;\n  }\n  .overflow-y-auto {\n    overflow-y: auto;\n  }\n  .overscroll-contain {\n    overscroll-behavior: contain;\n  }\n  .rounded {\n    border-radius: 0.25rem;\n  }\n  .rounded-\\[2px\\] {\n    border-radius: 2px;\n  }\n  .rounded-\\[var\\(--studio-radius\\)\\] {\n    border-radius: var(--studio-radius);\n  }\n  .rounded-full {\n    border-radius: calc(infinity * 1px);\n  }\n  .rounded-lg {\n    border-radius: 0.5rem;\n  }\n  .rounded-md {\n    border-radius: 0.375rem;\n  }\n  .rounded-none {\n    border-radius: 0;\n  }\n  .rounded-xl {\n    border-radius: 0.75rem;\n  }\n  .rounded-br-xl {\n    border-bottom-right-radius: 0.75rem;\n  }\n  .border {\n    border-style: var(--tw-border-style);\n    border-width: 1px;\n  }\n  .border-0 {\n    border-style: var(--tw-border-style);\n    border-width: 0px;\n  }\n  .border-t {\n    border-top-style: var(--tw-border-style);\n    border-top-width: 1px;\n  }\n  .border-r {\n    border-right-style: var(--tw-border-style);\n    border-right-width: 1px;\n  }\n  .border-b {\n    border-bottom-style: var(--tw-border-style);\n    border-bottom-width: 1px;\n  }\n  .border-b-2 {\n    border-bottom-style: var(--tw-border-style);\n    border-bottom-width: 2px;\n  }\n  .border-l-4 {\n    border-left-style: var(--tw-border-style);\n    border-left-width: 4px;\n  }\n  .border-dashed {\n    --tw-border-style: dashed;\n    border-style: dashed;\n  }\n  .border-\\[var\\(--hairline\\)\\] {\n    border-color: var(--hairline);\n  }\n  .border-\\[var\\(--hairline-strong\\)\\] {\n    border-color: var(--hairline-strong);\n  }\n  .border-\\[var\\(--input\\)\\] {\n    border-color: var(--input);\n  }\n  .border-\\[var\\(--studio-black\\)\\] {\n    border-color: var(--studio-black);\n  }\n  .border-\\[var\\(--studio-divider\\)\\] {\n    border-color: var(--studio-divider);\n  }\n  .border-transparent {\n    border-color: transparent;\n  }\n  .border-b-\\[var\\(--hairline\\)\\] {\n    border-bottom-color: var(--hairline);\n  }\n  .border-l-\\[var\\(--studio-black\\)\\] {\n    border-left-color: var(--studio-black);\n  }\n  .border-l-transparent {\n    border-left-color: transparent;\n  }\n  .bg-\\[var\\(--destructive\\)\\]\\/5 {\n    background-color: var(--destructive);\n    @supports (color: color-mix(in lab, red, red)) {\n      background-color: color-mix(in oklab, var(--destructive) 5%, transparent);\n    }\n  }\n  .bg-\\[var\\(--muted\\)\\] {\n    background-color: var(--muted);\n  }\n  .bg-\\[var\\(--primary\\)\\] {\n    background-color: var(--primary);\n  }\n  .bg-\\[var\\(--studio-action-soft\\)\\] {\n    background-color: var(--studio-action-soft);\n  }\n  .bg-\\[var\\(--studio-black\\)\\] {\n    background-color: var(--studio-black);\n  }\n  .bg-\\[var\\(--studio-divider\\)\\] {\n    background-color: var(--studio-divider);\n  }\n  .bg-\\[var\\(--studio-lime\\)\\] {\n    background-color: var(--studio-lime);\n  }\n  .bg-\\[var\\(--studio-muted\\)\\] {\n    background-color: var(--studio-muted);\n  }\n  .bg-\\[var\\(--studio-selected\\)\\] {\n    background-color: var(--studio-selected);\n  }\n  .bg-\\[var\\(--studio-tag-blue-bg\\,\\#e6f2fc\\)\\] {\n    background-color: var(--studio-tag-blue-bg,#e6f2fc);\n  }\n  .bg-\\[var\\(--studio-tag-violet-bg\\,\\#f0ebfa\\)\\] {\n    background-color: var(--studio-tag-violet-bg,#f0ebfa);\n  }\n  .bg-\\[var\\(--studio-white\\)\\] {\n    background-color: var(--studio-white);\n  }\n  .bg-\\[var\\(--surface-card\\)\\] {\n    background-color: var(--surface-card);\n  }\n  .bg-\\[var\\(--surface-chrome\\)\\] {\n    background-color: var(--surface-chrome);\n  }\n  .bg-\\[var\\(--surface-raised\\)\\] {\n    background-color: var(--surface-raised);\n  }\n  .bg-\\[var\\(--warning\\)\\]\\/10 {\n    background-color: var(--warning);\n    @supports (color: color-mix(in lab, red, red)) {\n      background-color: color-mix(in oklab, var(--warning) 10%, transparent);\n    }\n  }\n  .bg-current {\n    background-color: currentcolor;\n  }\n  .bg-transparent {\n    background-color: transparent;\n  }\n  .bg-white\\/15 {\n    background-color: color-mix(in oklab, #fff 15%, transparent);\n  }\n  .p-2 {\n    padding: calc(0.25rem * 2);\n  }\n  .p-3 {\n    padding: calc(0.25rem * 3);\n  }\n  .p-4 {\n    padding: calc(0.25rem * 4);\n  }\n  .p-5 {\n    padding: calc(0.25rem * 5);\n  }\n  .p-6 {\n    padding: calc(0.25rem * 6);\n  }\n  .px-1 {\n    padding-inline: 0.25rem;\n  }\n  .px-1\\.5 {\n    padding-inline: calc(0.25rem * 1.5);\n  }\n  .px-2 {\n    padding-inline: calc(0.25rem * 2);\n  }\n  .px-3 {\n    padding-inline: calc(0.25rem * 3);\n  }\n  .px-4 {\n    padding-inline: calc(0.25rem * 4);\n  }\n  .px-5 {\n    padding-inline: calc(0.25rem * 5);\n  }\n  .px-6 {\n    padding-inline: calc(0.25rem * 6);\n  }\n  .px-7 {\n    padding-inline: calc(0.25rem * 7);\n  }\n  .py-0 {\n    padding-block: 0px;\n  }\n  .py-0\\.5 {\n    padding-block: calc(0.25rem * 0.5);\n  }\n  .py-1 {\n    padding-block: 0.25rem;\n  }\n  .py-1\\.5 {\n    padding-block: calc(0.25rem * 1.5);\n  }\n  .py-2 {\n    padding-block: calc(0.25rem * 2);\n  }\n  .py-3 {\n    padding-block: calc(0.25rem * 3);\n  }\n  .py-3\\.5 {\n    padding-block: calc(0.25rem * 3.5);\n  }\n  .py-4 {\n    padding-block: calc(0.25rem * 4);\n  }\n  .py-6 {\n    padding-block: calc(0.25rem * 6);\n  }\n  .py-px {\n    padding-block: 1px;\n  }\n  .pt-1 {\n    padding-top: 0.25rem;\n  }\n  .pt-5 {\n    padding-top: calc(0.25rem * 5);\n  }\n  .pr-2 {\n    padding-right: calc(0.25rem * 2);\n  }\n  .pr-10 {\n    padding-right: calc(0.25rem * 10);\n  }\n  .pb-4 {\n    padding-bottom: calc(0.25rem * 4);\n  }\n  .pb-6 {\n    padding-bottom: calc(0.25rem * 6);\n  }\n  .pl-5 {\n    padding-left: calc(0.25rem * 5);\n  }\n  .pl-\\[var\\(--df-depth\\)\\] {\n    padding-left: var(--df-depth);\n  }\n  .text-center {\n    text-align: center;\n  }\n  .text-left {\n    text-align: left;\n  }\n  .text-right {\n    text-align: right;\n  }\n  .font-mono {\n    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New',\n    monospace;\n  }\n  .text-base {\n    font-size: 1rem;\n    line-height: var(--tw-leading, calc(1.5 / 1));\n  }\n  .text-lg {\n    font-size: 1.125rem;\n    line-height: var(--tw-leading, calc(1.75 / 1.125));\n  }\n  .text-sm {\n    font-size: 0.875rem;\n    line-height: var(--tw-leading, calc(1.25 / 0.875));\n  }\n  .text-xl {\n    font-size: 1.25rem;\n    line-height: var(--tw-leading, calc(1.75 / 1.25));\n  }\n  .text-xs {\n    font-size: 0.75rem;\n    line-height: var(--tw-leading, calc(1 / 0.75));\n  }\n  .text-\\[11px\\] {\n    font-size: 11px;\n  }\n  .text-\\[13px\\] {\n    font-size: 13px;\n  }\n  .text-\\[15px\\] {\n    font-size: 15px;\n  }\n  .text-\\[17px\\] {\n    font-size: 17px;\n  }\n  .leading-5 {\n    --tw-leading: calc(0.25rem * 5);\n    line-height: calc(0.25rem * 5);\n  }\n  .leading-9 {\n    --tw-leading: calc(0.25rem * 9);\n    line-height: calc(0.25rem * 9);\n  }\n  .leading-\\[18px\\] {\n    --tw-leading: 18px;\n    line-height: 18px;\n  }\n  .leading-relaxed {\n    --tw-leading: 1.625;\n    line-height: 1.625;\n  }\n  .font-bold {\n    --tw-font-weight: 700;\n    font-weight: 700;\n  }\n  .font-medium {\n    --tw-font-weight: 500;\n    font-weight: 500;\n  }\n  .font-semibold {\n    --tw-font-weight: 600;\n    font-weight: 600;\n  }\n  .break-words {\n    overflow-wrap: break-word;\n  }\n  .break-all {\n    word-break: break-all;\n  }\n  .whitespace-nowrap {\n    white-space: nowrap;\n  }\n  .whitespace-pre-wrap {\n    white-space: pre-wrap;\n  }\n  .text-\\[color\\:var\\(--destructive\\)\\] {\n    color: var(--destructive);\n  }\n  .text-\\[color\\:var\\(--foreground\\)\\] {\n    color: var(--foreground);\n  }\n  .text-\\[color\\:var\\(--primary-foreground\\)\\] {\n    color: var(--primary-foreground);\n  }\n  .text-\\[color\\:var\\(--studio-action-ink\\)\\] {\n    color: var(--studio-action-ink);\n  }\n  .text-\\[color\\:var\\(--studio-black\\)\\] {\n    color: var(--studio-black);\n  }\n  .text-\\[color\\:var\\(--studio-legend\\)\\] {\n    color: var(--studio-legend);\n  }\n  .text-\\[color\\:var\\(--studio-lime\\)\\] {\n    color: var(--studio-lime);\n  }\n  .text-\\[color\\:var\\(--studio-muted\\)\\] {\n    color: var(--studio-muted);\n  }\n  .text-\\[color\\:var\\(--studio-tag-blue-ink\\,\\#235c86\\)\\] {\n    color: var(--studio-tag-blue-ink,#235c86);\n  }\n  .text-\\[color\\:var\\(--studio-tag-violet-ink\\,\\#66409b\\)\\] {\n    color: var(--studio-tag-violet-ink,#66409b);\n  }\n  .text-\\[color\\:var\\(--studio-white\\)\\] {\n    color: var(--studio-white);\n  }\n  .text-\\[color\\:var\\(--success\\)\\] {\n    color: var(--success);\n  }\n  .text-\\[color\\:var\\(--text-body\\)\\] {\n    color: var(--text-body);\n  }\n  .text-\\[color\\:var\\(--text-faint\\)\\] {\n    color: var(--text-faint);\n  }\n  .text-\\[color\\:var\\(--text-muted\\)\\] {\n    color: var(--text-muted);\n  }\n  .text-\\[color\\:var\\(--warning\\)\\] {\n    color: var(--warning);\n  }\n  .tabular-nums {\n    --tw-numeric-spacing: tabular-nums;\n    font-variant-numeric: var(--tw-ordinal,) var(--tw-slashed-zero,) var(--tw-numeric-figure,) var(--tw-numeric-spacing,) var(--tw-numeric-fraction,);\n  }\n  .accent-\\[var\\(--primary\\)\\] {\n    accent-color: var(--primary);\n  }\n  .accent-\\[var\\(--studio-black\\)\\] {\n    accent-color: var(--studio-black);\n  }\n  .opacity-0 {\n    opacity: 0%;\n  }\n  .shadow-lg {\n    --tw-shadow: 0 10px 15px -3px var(--tw-shadow-color, rgb(0 0 0 / 0.1)), 0 4px 6px -4px var(--tw-shadow-color, rgb(0 0 0 / 0.1));\n    box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n  }\n  .select-none {\n    -webkit-user-select: none;\n    user-select: none;\n  }\n  .\\[overflow-anchor\\:none\\] {\n    overflow-anchor: none;\n  }\n  .placeholder\\:text-\\[color\\:var\\(--text-muted\\)\\] {\n    &::placeholder {\n      color: var(--text-muted);\n    }\n  }\n  .before\\:invisible {\n    &::before {\n      content: var(--tw-content);\n      visibility: hidden;\n    }\n  }\n  .before\\:absolute {\n    &::before {\n      content: var(--tw-content);\n      position: absolute;\n    }\n  }\n  .before\\:inset-x-0 {\n    &::before {\n      content: var(--tw-content);\n      inset-inline: 0px;\n    }\n  }\n  .before\\:bottom-1\\.5 {\n    &::before {\n      content: var(--tw-content);\n      bottom: calc(0.25rem * 1.5);\n    }\n  }\n  .before\\:-z-10 {\n    &::before {\n      content: var(--tw-content);\n      z-index: calc(10 * -1);\n    }\n  }\n  .before\\:col-start-1 {\n    &::before {\n      content: var(--tw-content);\n      grid-column-start: 1;\n    }\n  }\n  .before\\:row-start-1 {\n    &::before {\n      content: var(--tw-content);\n      grid-row-start: 1;\n    }\n  }\n  .before\\:h-2 {\n    &::before {\n      content: var(--tw-content);\n      height: calc(0.25rem * 2);\n    }\n  }\n  .before\\:bg-\\[var\\(--studio-lime\\)\\] {\n    &::before {\n      content: var(--tw-content);\n      background-color: var(--studio-lime);\n    }\n  }\n  .before\\:text-xl {\n    &::before {\n      content: var(--tw-content);\n      font-size: 1.25rem;\n      line-height: var(--tw-leading, calc(1.75 / 1.25));\n    }\n  }\n  .before\\:font-bold {\n    &::before {\n      content: var(--tw-content);\n      --tw-font-weight: 700;\n      font-weight: 700;\n    }\n  }\n  .before\\:content-\\[attr\\(data-label\\)\\] {\n    &::before {\n      content: var(--tw-content);\n      --tw-content: attr(data-label);\n      content: var(--tw-content);\n    }\n  }\n  .first\\:pl-3 {\n    &:first-child {\n      padding-left: calc(0.25rem * 3);\n    }\n  }\n  .first\\:\\[clip-path\\:polygon\\(0_0\\,100\\%_0\\,calc\\(100\\%_-_11px\\)_100\\%\\,0_100\\%\\)\\] {\n    &:first-child {\n      clip-path: polygon(0 0,100% 0,calc(100% - 11px) 100%,0 100%);\n    }\n  }\n  .last\\:pr-3 {\n    &:last-child {\n      padding-right: calc(0.25rem * 3);\n    }\n  }\n  .last\\:\\[clip-path\\:polygon\\(11px_0\\,100\\%_0\\,100\\%_100\\%\\,0_100\\%\\)\\] {\n    &:last-child {\n      clip-path: polygon(11px 0,100% 0,100% 100%,0 100%);\n    }\n  }\n  .only\\:\\[clip-path\\:none\\] {\n    &:only-child {\n      clip-path: none;\n    }\n  }\n  .focus-within\\:ring-2 {\n    &:focus-within {\n      --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n      box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n    }\n  }\n  .focus-within\\:ring-\\[var\\(--ring\\)\\] {\n    &:focus-within {\n      --tw-ring-color: var(--ring);\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-divider\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-divider);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-navigation\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-navigation);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--studio-selected\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--studio-selected);\n      }\n    }\n  }\n  .hover\\:bg-\\[var\\(--surface-hover\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        background-color: var(--surface-hover);\n      }\n    }\n  }\n  .hover\\:text-\\[color\\:var\\(--studio-black\\)\\] {\n    &:hover {\n      @media (hover: hover) {\n        color: var(--studio-black);\n      }\n    }\n  }\n  .focus-visible\\:ring-0 {\n    &:focus-visible {\n      --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(0px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n      box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n    }\n  }\n  .focus-visible\\:ring-2 {\n    &:focus-visible {\n      --tw-ring-shadow: var(--tw-ring-inset,) 0 0 0 calc(2px + var(--tw-ring-offset-width)) var(--tw-ring-color, currentcolor);\n      box-shadow: var(--tw-inset-shadow), var(--tw-inset-ring-shadow), var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);\n    }\n  }\n  .focus-visible\\:ring-\\[var\\(--surface-card\\)\\] {\n    &:focus-visible {\n      --tw-ring-color: var(--surface-card);\n    }\n  }\n  .focus-visible\\:-outline-offset-2\\! {\n    &:focus-visible {\n      outline-offset: calc(2px * -1) !important;\n    }\n  }\n  .focus-visible\\:after\\:absolute {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        position: absolute;\n      }\n    }\n  }\n  .focus-visible\\:after\\:inset-x-4 {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        inset-inline: calc(0.25rem * 4);\n      }\n    }\n  }\n  .focus-visible\\:after\\:bottom-0\\.5 {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        bottom: calc(0.25rem * 0.5);\n      }\n    }\n  }\n  .focus-visible\\:after\\:h-0\\.5 {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        height: calc(0.25rem * 0.5);\n      }\n    }\n  }\n  .focus-visible\\:after\\:bg-current {\n    &:focus-visible {\n      &::after {\n        content: var(--tw-content);\n        background-color: currentcolor;\n      }\n    }\n  }\n  .disabled\\:cursor-not-allowed {\n    &:disabled {\n      cursor: not-allowed;\n    }\n  }\n  .disabled\\:opacity-50 {\n    &:disabled {\n      opacity: 50%;\n    }\n  }\n  .disabled\\:opacity-60 {\n    &:disabled {\n      opacity: 60%;\n    }\n  }\n  .data-\\[state\\=active\\]\\:bg-\\[var\\(--studio-black\\)\\] {\n    &[data-state=\"active\"] {\n      background-color: var(--studio-black);\n    }\n  }\n  .data-\\[state\\=active\\]\\:text-\\[color\\:var\\(--studio-white\\)\\] {\n    &[data-state=\"active\"] {\n      color: var(--studio-white);\n    }\n  }\n  .max-\\[700px\\]\\:grid-cols-1 {\n    @media (width < 700px) {\n      grid-template-columns: repeat(1, minmax(0, 1fr));\n    }\n  }\n  .\\[\\&_\\:focus-visible\\]\\:\\[outline\\:2px_solid_var\\(--ring\\)\\] {\n    & :focus-visible {\n      outline: 2px solid var(--ring);\n    }\n  }\n  .\\[\\&_\\:focus-visible\\]\\:outline-offset-2 {\n    & :focus-visible {\n      outline-offset: 2px;\n    }\n  }\n  .\\[\\&\\:not\\(\\:first-child\\)\\]\\:-ml-2 {\n    &:not(:first-child) {\n      margin-left: calc(0.25rem * -2);\n    }\n  }\n  .\\[\\&\\:not\\(\\:first-child\\)\\:not\\(\\:last-child\\)\\]\\:\\[clip-path\\:polygon\\(11px_0\\,100\\%_0\\,calc\\(100\\%_-_11px\\)_100\\%\\,0_100\\%\\)\\] {\n    &:not(:first-child):not(:last-child) {\n      clip-path: polygon(11px 0,100% 0,calc(100% - 11px) 100%,0 100%);\n    }\n  }\n}\n@property --tw-translate-x {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-translate-y {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-translate-z {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-space-y-reverse {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0;\n}\n@property --tw-border-style {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: solid;\n}\n@property --tw-leading {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-font-weight {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-ordinal {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-slashed-zero {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-numeric-figure {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-numeric-spacing {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-numeric-fraction {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-shadow-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-shadow-alpha {\n  syntax: \"<percentage>\";\n  inherits: false;\n  initial-value: 100%;\n}\n@property --tw-inset-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-inset-shadow-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-inset-shadow-alpha {\n  syntax: \"<percentage>\";\n  inherits: false;\n  initial-value: 100%;\n}\n@property --tw-ring-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-ring-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-inset-ring-color {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-inset-ring-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-ring-inset {\n  syntax: \"*\";\n  inherits: false;\n}\n@property --tw-ring-offset-width {\n  syntax: \"<length>\";\n  inherits: false;\n  initial-value: 0px;\n}\n@property --tw-ring-offset-color {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: #fff;\n}\n@property --tw-ring-offset-shadow {\n  syntax: \"*\";\n  inherits: false;\n  initial-value: 0 0 #0000;\n}\n@property --tw-content {\n  syntax: \"*\";\n  initial-value: \"\";\n  inherits: false;\n}\n@layer properties {\n  @supports ((-webkit-hyphens: none) and (not (margin-trim: inline))) or ((-moz-orient: inline) and (not (color:rgb(from red r g b)))) {\n    *, ::before, ::after, ::backdrop {\n      --tw-translate-x: 0;\n      --tw-translate-y: 0;\n      --tw-translate-z: 0;\n      --tw-space-y-reverse: 0;\n      --tw-border-style: solid;\n      --tw-leading: initial;\n      --tw-font-weight: initial;\n      --tw-ordinal: initial;\n      --tw-slashed-zero: initial;\n      --tw-numeric-figure: initial;\n      --tw-numeric-spacing: initial;\n      --tw-numeric-fraction: initial;\n      --tw-shadow: 0 0 #0000;\n      --tw-shadow-color: initial;\n      --tw-shadow-alpha: 100%;\n      --tw-inset-shadow: 0 0 #0000;\n      --tw-inset-shadow-color: initial;\n      --tw-inset-shadow-alpha: 100%;\n      --tw-ring-color: initial;\n      --tw-ring-shadow: 0 0 #0000;\n      --tw-inset-ring-color: initial;\n      --tw-inset-ring-shadow: 0 0 #0000;\n      --tw-ring-inset: initial;\n      --tw-ring-offset-width: 0px;\n      --tw-ring-offset-color: #fff;\n      --tw-ring-offset-shadow: 0 0 #0000;\n      --tw-content: \"\";\n    }\n  }\n}\n", K = "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50";
function q({ children: e, primary: t = !1, soft: n = !1, ...i }) {
	return /* @__PURE__ */ r("button", {
		type: "button",
		...i,
		className: `${t ? "border-transparent bg-[var(--primary)] text-[color:var(--primary-foreground)] hover:bg-[var(--studio-navigation)]" : n ? "border-transparent bg-[var(--studio-action-soft)] text-[color:var(--studio-action-ink)] hover:bg-[var(--studio-selected)]" : "border-[var(--hairline)] bg-[var(--surface-card)] text-[color:var(--foreground)] hover:bg-[var(--surface-hover)]"} min-h-9 shrink-0 rounded-lg border px-3 py-1.5 text-[13px] disabled:cursor-not-allowed disabled:opacity-50 ${i.className ?? ""}`,
		children: e
	});
}
function pe({ kind: e }) {
	return /* @__PURE__ */ r(R, {
		tone: e === "server" ? "violet" : "blue",
		icon: /* @__PURE__ */ r(I, {
			name: e,
			size: 12
		}),
		children: e === "browser" ? "前端" : "后端"
	});
}
function me({ value: e, onChange: t, sources: n, roomy: i = !1 }) {
	let a = (e) => n?.filter((t) => t === e).length;
	return /* @__PURE__ */ r(ne, {
		roomy: i,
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
function J({ children: e, warning: t = !1 }) {
	return /* @__PURE__ */ r("span", {
		className: `${t ? "bg-[var(--warning)]/10 text-[color:var(--warning)]" : "bg-[var(--studio-action-soft)] text-[color:var(--text-body)]"} inline-flex rounded px-1.5 py-0.5 text-xs`,
		children: e
	});
}
function Y({ checked: e, onChange: t, children: n, disabled: a = !1 }) {
	return /* @__PURE__ */ i("label", {
		className: "flex cursor-pointer items-start gap-2 text-[13px] text-[color:var(--text-muted)]",
		children: [/* @__PURE__ */ r("input", {
			type: "checkbox",
			className: "mt-0.5 size-4 accent-[var(--primary)]",
			checked: e,
			disabled: a,
			onChange: (e) => t(e.currentTarget.checked)
		}), n]
	});
}
function X({ value: e, label: t = "查看辅助 JSON" }) {
	return /* @__PURE__ */ i("details", {
		className: "min-w-0 rounded-lg border border-[var(--hairline)] bg-[var(--muted)] text-[13px]",
		children: [/* @__PURE__ */ r("summary", {
			className: "cursor-pointer px-3 py-2 text-[color:var(--text-muted)]",
			children: t
		}), /* @__PURE__ */ r("pre", {
			className: "max-h-64 overflow-auto whitespace-pre-wrap break-all border-t border-[var(--hairline)] p-3 text-xs text-[color:var(--foreground)]",
			children: JSON.stringify(e, null, 2)
		})]
	});
}
function Z({ title: e, children: t }) {
	return /* @__PURE__ */ i("div", {
		className: "flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[var(--hairline)] p-6 text-center",
		children: [/* @__PURE__ */ r("p", {
			className: "text-sm font-medium text-[color:var(--foreground)]",
			children: e
		}), /* @__PURE__ */ r("div", {
			className: "max-w-xl text-[13px] leading-relaxed text-[color:var(--text-muted)]",
			children: t
		})]
	});
}
function Q({ label: e, children: t }) {
	return /* @__PURE__ */ i("div", {
		className: "grid min-w-0 grid-cols-[100px_minmax(0,1fr)] gap-2 border-b border-[var(--hairline)] py-2 text-[13px]",
		children: [/* @__PURE__ */ r("dt", {
			className: "text-[color:var(--text-muted)]",
			children: e
		}), /* @__PURE__ */ r("dd", {
			className: "min-w-0 break-all text-[color:var(--foreground)]",
			children: t
		})]
	});
}
async function he(e, t) {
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
function ge({ value: t, label: n = "复制日志 ID" }) {
	let [a, o] = e.useState(""), s = e.useRef(null);
	return t ? /* @__PURE__ */ i("span", {
		ref: s,
		className: "inline-flex min-w-0 flex-wrap items-center gap-2",
		children: [
			/* @__PURE__ */ r("code", {
				className: "break-all text-xs",
				title: t,
				children: t
			}),
			/* @__PURE__ */ r(q, {
				onClick: () => {
					let e = s.current?.ownerDocument;
					e && he(t, e).then(() => o("已复制"), (e) => o(e instanceof Error ? e.message : "复制失败"));
				},
				children: n
			}),
			/* @__PURE__ */ r("span", {
				role: "status",
				className: "text-xs text-[color:var(--text-muted)]",
				children: a
			})
		]
	}) : /* @__PURE__ */ r("span", {
		className: "text-xs text-[color:var(--text-muted)]",
		children: "未提供日志 ID"
	});
}
function _e({ value: e }) {
	if (e === null) return null;
	let t = o(e), a = o(t.result_metadata), l = o(t.artifact), u = c(t.status) || c(t.state), d = o(t.host), f = o(t.owner);
	return /* @__PURE__ */ i("section", {
		"aria-label": "最近操作结果",
		className: "space-y-3 rounded-lg border border-[var(--hairline)] bg-[var(--muted)] p-3",
		children: [
			/* @__PURE__ */ i("div", {
				className: "flex flex-wrap items-center gap-2",
				children: [/* @__PURE__ */ r("h3", {
					className: "text-sm font-medium",
					children: "最近操作结果"
				}), u && /* @__PURE__ */ r(J, {
					warning: /failed|rejected|indeterminate|unconfirmed/.test(u),
					children: u
				})]
			}),
			c(t.reason) && /* @__PURE__ */ r("p", {
				className: "text-[13px] text-[color:var(--text-muted)]",
				children: c(t.reason)
			}),
			t.source === "host-dom" && /* @__PURE__ */ i(n, { children: [
				/* @__PURE__ */ r("h4", {
					className: "text-sm font-medium",
					children: "宿主节点 · 只读身份"
				}),
				/* @__PURE__ */ i("dl", { children: [
					/* @__PURE__ */ r(Q, {
						label: "名称",
						children: c(d.label, "未提供")
					}),
					/* @__PURE__ */ i(Q, {
						label: "标签 / 角色",
						children: [
							c(d.tag),
							" · ",
							c(d.role, "未提供")
						]
					}),
					/* @__PURE__ */ r(Q, {
						label: "插入能力",
						children: "此普通节点不可插入"
					}),
					/* @__PURE__ */ r(Q, {
						label: "最近公开槽位",
						children: typeof d.nearest_slot == "string" ? d.nearest_slot : c(o(d.nearest_slot).id, "未观测到真实公开祖先槽位")
					}),
					/* @__PURE__ */ r(Q, {
						label: "所在路由",
						children: typeof d.route == "string" ? d.route : c(o(d.route).path, "未提供")
					})
				] }),
				/* @__PURE__ */ r("p", {
					className: "text-[13px] text-[color:var(--text-muted)]",
					children: "该身份没有插件节点引用，不能点击、填值或作为插件动作目标。"
				})
			] }),
			c(f.pluginId) && /* @__PURE__ */ i("p", {
				className: "break-all text-[13px]",
				children: [
					"拾取归属：",
					/* @__PURE__ */ r("code", { children: c(f.pluginId) }),
					" · 代次 ",
					/* @__PURE__ */ r("code", { children: String(f.generation ?? "未提供") })
				]
			}),
			typeof t.matched == "number" && /* @__PURE__ */ i("p", {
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
			].some((e) => Array.isArray(t[e])) && /* @__PURE__ */ i("div", {
				className: "flex gap-4 text-sm",
				children: [
					/* @__PURE__ */ i("span", { children: ["新增 ", s(t.added).length] }),
					/* @__PURE__ */ i("span", { children: ["移除 ", s(t.removed).length] }),
					/* @__PURE__ */ i("span", { children: ["变更 ", s(t.changed).length] })
				]
			}),
			c(t.job_id) && /* @__PURE__ */ i("dl", { children: [/* @__PURE__ */ r(Q, {
				label: "原任务 ID",
				children: /* @__PURE__ */ r("code", { children: c(t.job_id) })
			}), /* @__PURE__ */ r(Q, {
				label: "任务状态",
				children: c(t.status, "请沿原任务入口查询")
			})] }),
			a.included === !1 && /* @__PURE__ */ i("p", {
				className: "text-[13px] text-[color:var(--text-muted)]",
				children: [
					"结果正文未收集：",
					c(a.type),
					"，",
					String(a.bytes ?? "未知"),
					" 字节。"
				]
			}),
			t.businessOutcome === "unknown" && /* @__PURE__ */ r("p", {
				className: "text-[13px] text-[color:var(--warning)]",
				children: "业务结果未知；合成事件派发不代表设备或业务操作成功。"
			}),
			c(l.id) && /* @__PURE__ */ i("p", {
				className: "text-[13px]",
				children: ["报告产物：", /* @__PURE__ */ r("code", { children: c(l.id) })]
			}),
			/* @__PURE__ */ r(X, { value: e })
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/timeline-view.tsx
function ve({ state: t, controller: a, initialQuery: l = "" }) {
	let [u, d] = e.useState(""), [f, p] = e.useState(""), [m, g] = e.useState(!0), [_, v] = e.useState(""), [y, b] = e.useState(!1), [x, S] = e.useState(null), [C, w] = e.useState(l), [T, E] = e.useState(!0), D = e.useRef(null);
	e.useEffect(() => {
		if (!y || !t.open || !t.sessionId || t.stale) return;
		let e = setInterval(() => {
			a.events();
		}, 3e3);
		return () => clearInterval(e);
	}, [
		a,
		y,
		t.open,
		t.sessionId,
		t.stale
	]), e.useEffect(() => {
		y && D.current?.scrollIntoView({ block: "nearest" });
	}, [t.events.length, y]);
	let O = t.events.filter((e) => (!u || e.target?.kind === u) && (!f || e.level === f) && (m || !t.target || e.target && t.observers.some((t) => h(t.target) === h(e.target))) && (!_ || `${e.label} ${e.logId ?? ""} ${e.target?.name ?? ""} ${e.target?.pluginId ?? ""}`.toLocaleLowerCase().includes(_.toLocaleLowerCase()))), k = o(t.logs);
	return /* @__PURE__ */ i("div", {
		className: "space-y-4",
		children: [
			/* @__PURE__ */ r("h2", {
				className: "text-[15px] font-semibold",
				children: "事件时间线与公共日志"
			}),
			/* @__PURE__ */ i("div", {
				className: "flex flex-wrap items-center gap-3",
				children: [
					/* @__PURE__ */ r(me, {
						value: u,
						onChange: d
					}),
					/* @__PURE__ */ i("select", {
						"aria-label": "事件级别",
						className: K,
						value: f,
						onChange: (e) => p(e.currentTarget.value),
						children: [
							/* @__PURE__ */ r("option", {
								value: "",
								children: "全部级别"
							}),
							/* @__PURE__ */ r("option", {
								value: "info",
								children: "信息"
							}),
							/* @__PURE__ */ r("option", {
								value: "error",
								children: "错误 / 未确认"
							})
						]
					}),
					/* @__PURE__ */ i(Y, {
						checked: m,
						onChange: g,
						children: ["包含历史会话 ", m ? "开" : "关"]
					}),
					/* @__PURE__ */ r("input", {
						"aria-label": "搜索事件",
						className: `${K} min-w-32 flex-1`,
						placeholder: "搜索事件、插件、日志 ID",
						value: _,
						onChange: (e) => v(e.currentTarget.value)
					}),
					/* @__PURE__ */ r("span", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: y ? "自动跟随中" : "已暂停跟随"
					}),
					/* @__PURE__ */ r(q, {
						onClick: () => b(!y),
						children: y ? "暂停跟随" : "继续跟随"
					}),
					/* @__PURE__ */ r(q, {
						disabled: !t.sessionId || !!t.busy,
						onClick: () => void a.events(),
						children: "读取下一页"
					})
				]
			}),
			(t.eventGap || t.droppedEvents > 0) && /* @__PURE__ */ i("p", {
				role: "status",
				className: "text-[13px] text-[color:var(--warning)]",
				children: [
					"事件游标存在缺口或截断：宿主已丢弃 ",
					t.droppedEvents,
					" 条。前端仅保留最近 500 条缓存，缺失不等于未发生。"
				]
			}),
			/* @__PURE__ */ i("div", {
				className: "grid grid-cols-[minmax(0,1.4fr)_minmax(230px,1fr)] gap-4 max-[700px]:grid-cols-1",
				children: [/* @__PURE__ */ i("section", {
					className: "max-h-80 min-w-0 overflow-auto rounded-lg border border-[var(--hairline)]",
					"aria-label": "事件列表",
					children: [O.length ? /* @__PURE__ */ i("table", {
						className: "w-full text-left text-[13px]",
						children: [/* @__PURE__ */ r("thead", {
							className: "sticky top-0 bg-[var(--muted)] text-[color:var(--text-muted)]",
							children: /* @__PURE__ */ i("tr", { children: [
								/* @__PURE__ */ r("th", {
									className: "p-2",
									children: "序号"
								}),
								/* @__PURE__ */ r("th", {
									className: "p-2",
									children: "事件"
								}),
								/* @__PURE__ */ r("th", {
									className: "p-2",
									children: "代次"
								})
							] })
						}), /* @__PURE__ */ r("tbody", { children: O.map((e) => /* @__PURE__ */ i("tr", {
							className: `${x?.key === e.key ? "bg-[var(--studio-selected)]" : "hover:bg-[var(--surface-hover)]"} border-t border-[var(--hairline)]`,
							children: [
								/* @__PURE__ */ r("td", {
									className: "p-2 font-mono text-xs",
									children: e.sequence
								}),
								/* @__PURE__ */ i("td", {
									className: "p-2",
									children: [e.target && /* @__PURE__ */ i("span", {
										className: "flex items-center gap-2 break-all text-xs",
										children: [/* @__PURE__ */ r(pe, { kind: e.target.kind }), j(e.target)]
									}), /* @__PURE__ */ r("button", {
										type: "button",
										className: `${e.level === "error" ? "text-[color:var(--destructive)]" : ""} w-full break-all text-left`,
										onClick: () => S(e),
										children: e.label
									})]
								}),
								/* @__PURE__ */ r("td", {
									className: "p-2 font-mono text-xs",
									children: e.target?.generation ?? "未知"
								})
							]
						}, e.key)) })]
					}) : /* @__PURE__ */ r(Z, {
						title: "暂无匹配的已缓存事件",
						children: "可手动读取下一页，或继续跟随。暂停仅影响自动读取，不暂停业务。"
					}), /* @__PURE__ */ r("div", { ref: D })]
				}), /* @__PURE__ */ r("section", {
					className: "min-w-0 space-y-3 rounded-lg border border-[var(--hairline)] p-3",
					"aria-label": "事件详情",
					children: x ? /* @__PURE__ */ i(n, { children: [
						/* @__PURE__ */ r("h3", {
							className: "break-all text-sm font-medium",
							children: x.label
						}),
						/* @__PURE__ */ r(J, {
							warning: x.level === "error",
							children: x.level
						}),
						/* @__PURE__ */ i("p", {
							className: "break-all text-xs text-[color:var(--text-muted)]",
							children: [
								x.target ? j(x.target) : "目标未知",
								" · ",
								x.target?.generation ?? "代次未知"
							]
						}),
						/* @__PURE__ */ r(ge, { value: x.logId }),
						/* @__PURE__ */ r(X, {
							value: x.raw,
							label: "事件详情"
						})
					] }) : /* @__PURE__ */ r(Z, { title: "选择事件查看详情" })
				})]
			}),
			/* @__PURE__ */ i("section", {
				ref: e.useCallback((e) => {
					l && e?.scrollIntoView?.({ block: "start" });
				}, [l]),
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ r("h3", {
						className: "text-sm font-semibold",
						children: "服务器公共日志搜索"
					}),
					/* @__PURE__ */ i("form", {
						className: "flex flex-wrap gap-2",
						onSubmit: (e) => {
							e.preventDefault(), a.logs(C, T);
						},
						children: [
							/* @__PURE__ */ i("select", {
								"aria-label": "日志查询方式",
								className: K,
								value: T ? "id" : "text",
								onChange: (e) => E(e.currentTarget.value === "id"),
								children: [/* @__PURE__ */ r("option", {
									value: "id",
									children: "日志 ID / 任务 ID"
								}), /* @__PURE__ */ r("option", {
									value: "text",
									children: "关键词"
								})]
							}),
							/* @__PURE__ */ r("input", {
								"aria-label": "日志查询",
								className: `${K} min-w-40 flex-1`,
								value: C,
								onChange: (e) => w(e.currentTarget.value),
								placeholder: T ? "填写完整日志 ID 或任务 ID" : "1 至 128 字节搜索词"
							}),
							/* @__PURE__ */ r(q, {
								type: "submit",
								disabled: !!t.busy || !C.trim(),
								children: "查询日志"
							}),
							t.logId && /* @__PURE__ */ r(q, {
								onClick: () => {
									E(!0), w(t.logId ?? "");
								},
								children: "带入最近日志 ID"
							})
						]
					}),
					k.limited === !0 && /* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--warning)]",
						children: "结果已截断，仅展示公开搜索返回的有界条目。"
					}),
					t.logs !== null && /* @__PURE__ */ r("div", {
						className: "max-h-72 overflow-auto",
						children: s(k.entries).length ? s(k.entries).map((e, t) => {
							let n = o(e);
							return /* @__PURE__ */ i("article", {
								className: "space-y-1 border-b border-[var(--hairline)] py-2 text-[13px]",
								children: [
									/* @__PURE__ */ i("div", {
										className: "flex flex-wrap gap-2",
										children: [
											/* @__PURE__ */ r(J, {
												warning: c(n.level).toLowerCase() === "error",
												children: c(n.level)
											}),
											/* @__PURE__ */ r("time", {
												className: "text-xs text-[color:var(--text-muted)]",
												children: c(n.timestamp)
											}),
											/* @__PURE__ */ r("code", {
												className: "text-xs",
												children: c(n.code)
											})
										]
									}),
									/* @__PURE__ */ r("p", {
										className: "break-all",
										children: c(n.message)
									}),
									/* @__PURE__ */ r(ge, { value: c(n.log_id) || null })
								]
							}, t);
						}) : /* @__PURE__ */ r("p", {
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
//#region ../examples/browser-debugger/src/tree-utils.ts
function ye(e, t) {
	let n = new Map(t.map((e) => [e.id, e])), r = /* @__PURE__ */ new Set([e.id]), i = e.parentId, a = 0;
	for (; i && a < 32 && !r.has(i);) r.add(i), a++, i = n.get(i)?.parentId ?? null;
	return a;
}
function be(e, t, n, r) {
	let i = new Map(e.map((e) => [e.id, e])), a = e.filter((e) => (!t.name || `${e.name} ${e.id}`.toLocaleLowerCase().includes(t.name.toLocaleLowerCase())) && (!t.role || e.role === t.role) && (!t.hidden || c(e.raw.hidden) === t.hidden) && (!t.disabled || c(e.raw.disabled) === t.disabled) && (!r || r.includes(e.id))), o = !!(t.name || t.role || t.hidden || t.disabled || r), s = new Set(a.map((e) => e.id));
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
//#region ../examples/browser-debugger/src/tree-view.tsx
var xe = (e) => e === "yes" ? "是" : e === "no" ? "否" : "未知";
function Se({ state: t, controller: a }) {
	let [l, u] = e.useState(""), [f, p] = e.useState(""), [m, h] = e.useState(""), [g, _] = e.useState(""), [v, y] = e.useState(/* @__PURE__ */ new Set()), [b, x] = e.useState(!1), [S, C] = e.useState(!1), [w, T] = e.useState(""), [E, D] = e.useState("click"), [O, k] = e.useState("{\"query\":{\"role\":\"button\"},\"condition\":\"exists\"}"), [A, j] = e.useState(""), [M, N] = e.useState(""), [P, F] = e.useState(""), I = t.tree?.nodes ?? [], L = be(I, {
		name: l,
		role: f,
		hidden: m,
		disabled: g
	}, v, t.queries), R = I.find((e) => e.id === t.selectedNodeId), z = t.stale || !t.connected || !t.sessionId || !!t.busy, B = o(o(t.inspection).capabilities), ee = e.useRef(null);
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
			let n = d(e);
			F(""), t(n);
		} catch (e) {
			F(e instanceof Error ? e.message : "JSON 无效");
		}
	}
	let ne = o(o(t.tree?.raw).page), H = o(o(t.tree?.raw).coverage);
	return /* @__PURE__ */ i("div", {
		className: "flex min-h-0 flex-1 flex-col gap-3",
		children: [
			/* @__PURE__ */ i("div", {
				className: "flex flex-wrap items-center gap-2",
				children: [
					/* @__PURE__ */ i("label", {
						className: "flex min-w-0 items-center gap-2 text-[13px]",
						children: ["挂载根", /* @__PURE__ */ i("select", {
							"aria-label": "挂载根",
							className: K,
							value: t.rootId,
							disabled: t.stale || !!t.busy,
							onChange: (e) => a.setRoot(e.currentTarget.value),
							children: [/* @__PURE__ */ r("option", {
								value: "",
								children: t.roots.length > 1 ? "请明确选择挂载根" : "暂无挂载根"
							}), t.roots.map((e) => /* @__PURE__ */ i("option", {
								value: e.id,
								children: [
									e.label || e.id,
									" · ",
									e.id
								]
							}, e.id))]
						})]
					}),
					/* @__PURE__ */ r(q, {
						disabled: z || t.roots.length > 1 && !t.rootId,
						onClick: () => void a.tree(),
						children: "读取新快照"
					}),
					/* @__PURE__ */ r(q, {
						disabled: z || B.pick === !1,
						title: B.pick === !1 ? "宿主未提供公开拾取能力" : "点击插件节点；Esc 取消",
						onClick: () => void a.action("pick", null, "", !1, !1),
						children: "拾取节点"
					}),
					/* @__PURE__ */ r(q, {
						disabled: z,
						onClick: () => void a.overview(),
						children: "公开槽位与路由"
					}),
					t.tree && /* @__PURE__ */ r(J, {
						warning: t.stale,
						children: t.stale ? "已过期 · 只读" : "只读观测快照"
					})
				]
			}),
			/* @__PURE__ */ r("p", {
				className: "rounded-md bg-[var(--muted)] px-3 py-2 text-[13px] text-[color:var(--text-muted)]",
				children: "可观测节点不等于公开插入槽位。隐藏、遮挡和虚拟内容可能未知；不完整采集不能证明节点不存在。"
			}),
			t.target?.kind === "server" ? /* @__PURE__ */ r(Z, {
				title: "服务器目标不提供浏览器 UI 树",
				children: "可以检查公开服务、查询事件和服务器日志，试调用仍沿原任务执行。"
			}) : t.tree ? /* @__PURE__ */ i("div", {
				className: "grid min-h-80 flex-1 grid-cols-[minmax(190px,28%)_minmax(0,1fr)] gap-4 max-[700px]:grid-cols-1",
				children: [/* @__PURE__ */ i("section", {
					"aria-label": "UI 结构树",
					className: "flex min-h-0 flex-col rounded-lg border border-[var(--hairline)]",
					children: [
						/* @__PURE__ */ i("div", {
							className: "space-y-2 border-b border-[var(--hairline)] p-3",
							children: [/* @__PURE__ */ r("input", {
								className: `${K} w-full`,
								placeholder: "搜索名称或节点 ID",
								"aria-label": "搜索节点",
								value: l,
								onChange: (e) => u(e.currentTarget.value)
							}), /* @__PURE__ */ i("details", {
								className: "text-[13px] text-[color:var(--text-muted)]",
								children: [
									/* @__PURE__ */ r("summary", {
										className: "cursor-pointer",
										children: "高级筛选与语义查询"
									}),
									/* @__PURE__ */ i("div", {
										className: "mt-2 grid grid-cols-2 gap-2",
										children: [/* @__PURE__ */ i("select", {
											"aria-label": "语义角色",
											className: K,
											value: f,
											onChange: (e) => p(e.currentTarget.value),
											children: [/* @__PURE__ */ r("option", {
												value: "",
												children: "全部角色"
											}), [...new Set(I.map((e) => e.role))].filter(Boolean).map((e) => /* @__PURE__ */ r("option", { children: e }, e))]
										}), /* @__PURE__ */ i("select", {
											"aria-label": "隐藏状态",
											className: K,
											value: m,
											onChange: (e) => h(e.currentTarget.value),
											children: [
												/* @__PURE__ */ r("option", {
													value: "",
													children: "全部隐藏状态"
												}),
												/* @__PURE__ */ r("option", {
													value: "yes",
													children: "已隐藏"
												}),
												/* @__PURE__ */ r("option", {
													value: "no",
													children: "未隐藏"
												}),
												/* @__PURE__ */ r("option", {
													value: "unknown",
													children: "隐藏未知"
												})
											]
										})]
									}),
									/* @__PURE__ */ i("select", {
										"aria-label": "禁用状态",
										className: `${K} w-full`,
										value: g,
										onChange: (e) => _(e.currentTarget.value),
										children: [
											/* @__PURE__ */ r("option", {
												value: "",
												children: "全部禁用状态"
											}),
											/* @__PURE__ */ r("option", {
												value: "yes",
												children: "已禁用"
											}),
											/* @__PURE__ */ r("option", {
												value: "no",
												children: "未禁用"
											}),
											/* @__PURE__ */ r("option", {
												value: "unknown",
												children: "禁用未知"
											})
										]
									}),
									/* @__PURE__ */ i("div", {
										className: "flex flex-wrap gap-2",
										children: [/* @__PURE__ */ r(q, {
											disabled: z,
											onClick: () => void a.query({
												...l ? { name: l } : {},
												...f ? { role: f } : {},
												...m ? { hidden: m } : {},
												...g ? { disabled: g } : {},
												limit: 500
											}),
											children: "按语义查询"
										}), t.queries && /* @__PURE__ */ r(q, {
											onClick: () => a.clearQuery(),
											children: "清除查询"
										})]
									})
								]
							})]
						}),
						/* @__PURE__ */ i("ul", {
							ref: ee,
							role: "tree",
							"aria-label": "已观测节点",
							className: "min-h-44 flex-1 overflow-auto p-2",
							children: [L.map((e, n) => {
								let o = I.some((t) => t.parentId === e.id), s = { "--df-depth": `${8 + ye(e, I) * 14}px` };
								return /* @__PURE__ */ i("li", {
									role: "none",
									className: "flex items-center",
									children: [o && /* @__PURE__ */ r("button", {
										type: "button",
										"aria-label": `${v.has(e.id) ? "展开" : "折叠"} ${e.name || e.role}`,
										className: "size-6 shrink-0 rounded text-[color:var(--text-muted)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2!",
										onClick: () => te(e),
										children: v.has(e.id) ? "▸" : "▾"
									}), /* @__PURE__ */ i("button", {
										type: "button",
										role: "treeitem",
										"aria-selected": e.id === t.selectedNodeId,
										"aria-level": ye(e, I) + 1,
										"aria-expanded": o ? !v.has(e.id) : void 0,
										style: s,
										className: `${e.id === t.selectedNodeId ? "bg-[var(--studio-selected)]" : "hover:bg-[var(--surface-hover)]"} min-h-9 min-w-0 flex-1 rounded py-2 pr-2 pl-[var(--df-depth)] text-left text-[13px] text-[color:var(--foreground)] focus-visible:-outline-offset-2!`,
										title: `${e.role} · ${e.name}\n${e.id}`,
										onClick: () => a.setNode(e.id),
										onKeyDown: (t) => {
											let r = t.key === "ArrowDown" ? 1 : t.key === "ArrowUp" ? -1 : 0, i = L[n + r];
											r && i && (t.preventDefault(), a.setNode(i.id), (t.currentTarget.closest("[role=tree]")?.querySelectorAll("[role=treeitem]"))?.[n + r]?.focus()), (t.key === "ArrowLeft" || t.key === "ArrowRight") && o && (t.preventDefault(), y((n) => {
												let r = new Set(n);
												return t.key === "ArrowLeft" ? r.add(e.id) : r.delete(e.id), r;
											}));
										},
										children: [/* @__PURE__ */ r("span", {
											className: "block truncate font-medium",
											children: e.name || e.role || e.raw.tag?.toString() || "未命名节点"
										}), /* @__PURE__ */ i("span", {
											className: "block truncate text-xs text-[color:var(--text-muted)]",
											children: [
												e.role,
												" · ",
												e.id
											]
										})]
									})]
								}, e.id);
							}), !L.length && /* @__PURE__ */ r("li", {
								className: "p-3 text-[13px] text-[color:var(--text-muted)]",
								children: "当前页没有匹配节点。"
							})]
						}),
						/* @__PURE__ */ i("div", {
							className: "border-t border-[var(--hairline)] p-2 text-xs text-[color:var(--text-muted)]",
							children: [
								"已加载 ",
								I.length,
								" / ",
								typeof ne.total == "number" ? ne.total : I.length,
								" 节点",
								typeof ne.nextOffset == "number" && /* @__PURE__ */ r(q, {
									disabled: z,
									onClick: () => void a.nextTreePage(),
									children: "加载下一页"
								})
							]
						})
					]
				}), /* @__PURE__ */ i("section", {
					"aria-label": "节点详情",
					className: "min-h-0 space-y-3 overflow-auto rounded-lg border border-[var(--hairline)] p-4",
					children: [R ? /* @__PURE__ */ i(n, { children: [
						/* @__PURE__ */ i("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [
								/* @__PURE__ */ r("h3", {
									className: "text-[15px] font-semibold",
									children: R.name || R.role
								}),
								/* @__PURE__ */ r(J, { children: c(R.raw.kind, "节点") }),
								t.stale && /* @__PURE__ */ r(J, {
									warning: !0,
									children: "当时观测 · 已过期"
								})
							]
						}),
						/* @__PURE__ */ i("dl", { children: [
							/* @__PURE__ */ r(Q, {
								label: "节点 ID",
								children: /* @__PURE__ */ r("code", { children: R.id })
							}),
							/* @__PURE__ */ r(Q, {
								label: "节点引用",
								children: /* @__PURE__ */ i("code", { children: [
									"g",
									R.generation,
									" / r",
									R.revision
								] })
							}),
							/* @__PURE__ */ r(Q, {
								label: "所属表面",
								children: /* @__PURE__ */ r("code", { children: c(R.raw.surfaceId, "未提供") })
							}),
							/* @__PURE__ */ r(Q, {
								label: "语义角色",
								children: R.role || "未提供"
							}),
							/* @__PURE__ */ i(Q, {
								label: "状态证据",
								children: [
									"隐藏 ",
									xe(R.raw.hidden),
									" · 禁用 ",
									xe(R.raw.disabled),
									" · 可见 ",
									xe(R.raw.visible)
								]
							}),
							/* @__PURE__ */ i(Q, {
								label: "动作约束",
								children: [
									c(R.raw.actionPolicy, "unknown"),
									" · ",
									R.raw.confirmationRequired ? "需要原操作确认" : "仍需本次显式动作"
								]
							}),
							/* @__PURE__ */ r(Q, {
								label: "插入能力",
								children: "仅公开槽位可接入；此节点不授予插入权限"
							})
						] }),
						/* @__PURE__ */ i("div", {
							className: "flex flex-wrap gap-2",
							children: [/* @__PURE__ */ r(q, {
								disabled: z,
								onClick: () => void a.action("highlight", R, "", !1, !1),
								children: "临时高亮"
							}), /* @__PURE__ */ r(J, {
								warning: R.raw.opaque === !0,
								children: R.raw.opaque ? "不透明内容" : "仅观测 DOM"
							})]
						}),
						/* @__PURE__ */ i("div", {
							className: "space-y-3 rounded-md bg-[var(--muted)] p-3",
							children: [
								/* @__PURE__ */ r("h4", {
									className: "text-sm font-medium",
									children: "显式节点动作"
								}),
								/* @__PURE__ */ i("select", {
									"aria-label": "节点动作类型",
									className: K,
									value: E,
									onChange: (e) => {
										D(e.currentTarget.value), x(!1), C(!1);
									},
									children: [
										/* @__PURE__ */ r("option", {
											value: "click",
											children: "点击"
										}),
										/* @__PURE__ */ r("option", {
											value: "fill",
											children: "填值"
										}),
										/* @__PURE__ */ r("option", {
											value: "select",
											children: "选择选项"
										}),
										/* @__PURE__ */ r("option", {
											value: "scroll",
											children: "滚动至节点"
										})
									]
								}),
								(E === "fill" || E === "select") && /* @__PURE__ */ r("textarea", {
									"aria-label": E === "select" ? "选项值，每行一项" : "填充值",
									className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50 min-h-20 w-full",
									value: w,
									onChange: (e) => {
										T(e.currentTarget.value), x(!1), C(!1);
									},
									placeholder: E === "select" ? "每行一个选项值" : "原生输入框的新值"
								}),
								/* @__PURE__ */ r(Y, {
									disabled: t.stale,
									checked: b,
									onChange: x,
									children: "确认对此节点执行本次动作"
								}),
								/* @__PURE__ */ r(Y, {
									disabled: t.stale,
									checked: S,
									onChange: C,
									children: "允许未知副作用，可能间接影响设备或外部资源"
								}),
								/* @__PURE__ */ r(q, {
									disabled: z || !b || !S,
									primary: !0,
									onClick: () => {
										a.action(E, R, w, b, S), x(!1), C(!1);
									},
									children: "执行一次"
								})
							]
						}),
						/* @__PURE__ */ r(X, {
							value: R.raw.layout ?? null,
							label: "布局与裁切证据"
						}),
						/* @__PURE__ */ r(X, {
							value: R.raw,
							label: "节点属性与元数据"
						})
					] }) : o(t.result).source === "host-dom" ? /* @__PURE__ */ r(_e, { value: t.result }) : /* @__PURE__ */ r(Z, {
						title: "选择左侧节点查看详情",
						children: "节点标识与修订绑定当前快照；读取新快照后动作仍由宿主核验。"
					}), /* @__PURE__ */ i("p", {
						className: "text-xs text-[color:var(--text-muted)]",
						children: [
							"快照 ",
							/* @__PURE__ */ r("code", { children: t.tree.id }),
							" · ",
							new Date(t.tree.observedAt).toLocaleString(),
							" · 覆盖 ",
							c(H.completeness, "未知"),
							s(H.truncation).length ? " · 已截断" : ""
						]
					})]
				})]
			}) : /* @__PURE__ */ r(Z, {
				title: t.roots.length ? "尚未读取此挂载根的快照" : "目标未提供已实例化的挂载根",
				children: t.roots.length > 1 ? "选择一个挂载根，再读取结构树。" : "未打开页面不会生成 UI 树。可以查询公开目录或在原业务入口打开页面后刷新检查。"
			}),
			t.target?.kind === "browser" && /* @__PURE__ */ i("details", {
				className: "rounded-lg border border-[var(--hairline)] p-3 text-[13px]",
				children: [
					/* @__PURE__ */ r("summary", {
						className: "cursor-pointer font-medium",
						children: "快照差异与结构断言"
					}),
					/* @__PURE__ */ i("div", {
						className: "mt-3 flex flex-wrap items-center gap-2",
						children: [
							/* @__PURE__ */ i("label", { children: ["差异前 ", /* @__PURE__ */ i("select", {
								"aria-label": "差异前快照",
								className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50",
								value: A,
								onChange: (e) => j(e.currentTarget.value),
								children: [/* @__PURE__ */ r("option", {
									value: "",
									children: "选择快照"
								}), t.trees.map((e) => /* @__PURE__ */ r("option", { children: e.id }, e.id))]
							})] }),
							/* @__PURE__ */ i("label", { children: ["差异后 ", /* @__PURE__ */ i("select", {
								"aria-label": "差异后快照",
								className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50",
								value: M,
								onChange: (e) => N(e.currentTarget.value),
								children: [/* @__PURE__ */ r("option", {
									value: "",
									children: "选择快照"
								}), t.trees.map((e) => /* @__PURE__ */ r("option", { children: e.id }, e.id))]
							})] }),
							/* @__PURE__ */ r(q, {
								disabled: z || !A || !M || A === M,
								onClick: () => void a.diff(A, M),
								children: "比较差异"
							})
						]
					}),
					/* @__PURE__ */ i("label", {
						className: "mt-3 block text-[color:var(--text-muted)]",
						children: ["断言 JSON", /* @__PURE__ */ r("textarea", {
							"aria-label": "结构断言 JSON",
							className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50 mt-1 min-h-20 w-full font-mono",
							value: O,
							onChange: (e) => k(e.currentTarget.value)
						})]
					}),
					/* @__PURE__ */ r("p", {
						className: "my-2 text-xs text-[color:var(--text-muted)]",
						children: "支持 exists / absent / count / enabled / visible / valid 及布局条件；布局证据不足时返回无法判定。"
					}),
					P && /* @__PURE__ */ r("p", {
						role: "alert",
						className: "text-[color:var(--destructive)]",
						children: P
					}),
					/* @__PURE__ */ r(q, {
						disabled: z || !t.rootId,
						onClick: () => V(O, a.assertion),
						children: "执行断言"
					})
				]
			})
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/targets-view.tsx
function Ce({ state: t, controller: n, narrow: a }) {
	let [o, s] = e.useState(""), [c, l] = e.useState(!1), [u, d] = e.useState({}), f = t.requested, p = new Set(t.observers.map((e) => h(e.target))), [m, g] = e.useState(() => f ? [] : N(t.observers.map((e) => e.target), t.instanceId).map((e) => P(e.components))), _ = N(t.targets, t.instanceId).filter((e) => !f || e.components.some((e) => f.candidates.some((t) => t.kind === e.kind && t.pluginId === e.pluginId))).map((e) => {
		let n = e.components.find((e) => e.instanceId && p.has(h(e)))?.instanceId, r = u[e.key] || n || e.preferred, i = e.members(r), a = P(i), o = i.length > 0 && i.every((e) => p.has(h(e))), s = i.some((e) => t.observers.some((t) => h(t.target) === h(e) && t.issue) || t.stale && t.target && h(t.target) === h(e));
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
		if (!f) return;
		let e = _.filter((e) => e.ready);
		g(e.length === 1 ? [e[0].selection] : []);
	}, [f, t.targets]);
	let v = m.flatMap((e) => _.filter((t) => t.ready && t.selection === e)), y = o.trim().toLowerCase(), b = _.filter((e) => e.name.toLowerCase().includes(y) || e.components.some((e) => e.pluginId.toLowerCase().includes(y) || e.installationId?.toLowerCase().includes(y))).sort((e, t) => Number(t.running) - Number(e.running) || e.name.localeCompare(t.name, "zh-CN")), x = (e) => g((t) => t.includes(e) ? t.filter((t) => t !== e) : [...t, e]), S = !!t.busy;
	return /* @__PURE__ */ i("div", {
		className: `${a ? "flex-col" : ""} flex min-h-0 flex-1`,
		children: [/* @__PURE__ */ i("section", {
			className: "flex min-h-0 min-w-0 flex-1 flex-col",
			children: [/* @__PURE__ */ i("div", {
				className: `${a ? "p-3" : "px-7 py-6"} space-y-4`,
				children: [
					/* @__PURE__ */ i("div", {
						className: "flex items-center gap-2",
						children: [/* @__PURE__ */ r("h2", {
							className: "mr-auto text-xl font-semibold",
							children: "选择插件"
						}), /* @__PURE__ */ r(q, {
							disabled: S,
							onClick: () => void n.refreshTargets(),
							children: "刷新列表"
						})]
					}),
					f ? /* @__PURE__ */ i("div", {
						className: "flex items-center gap-2 text-[13px]",
						children: ["来自资源市场", /* @__PURE__ */ r(q, {
							onClick: () => n.clearRequested(),
							children: "显示全部插件"
						})]
					}) : !a && /* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "点「单独调试」直接进入，或勾选多个插件一起查看记录。"
					}),
					/* @__PURE__ */ r(H, {
						"aria-label": "筛选插件",
						value: o,
						onChange: (e) => s(e.currentTarget.value),
						placeholder: "搜索插件名称"
					})
				]
			}), /* @__PURE__ */ i("div", {
				className: `${a ? "px-3" : "px-7"} min-h-0 flex-1 overflow-y-auto overscroll-contain`,
				children: [!b.length && /* @__PURE__ */ r(Z, {
					title: _.length ? "没有匹配的插件" : f ? "候选插件尚未运行" : "暂无可调试插件",
					children: _.length ? /* @__PURE__ */ r(q, {
						onClick: () => s(""),
						children: "清除筛选"
					}) : "请确认插件已启用，再刷新列表。"
				}), b.map((e) => {
					let { selection: a, name: o, running: s, offline: c, ready: l } = e, u = m.includes(a);
					return /* @__PURE__ */ i("article", {
						className: `${u && !s ? "bg-[var(--surface-chrome)]" : "hover:bg-[var(--surface-hover)]"} flex min-h-[70px] flex-wrap items-center gap-3 border-t border-[var(--hairline)] px-3 py-2`,
						children: [
							/* @__PURE__ */ i("label", {
								className: "flex min-w-32 flex-1 cursor-pointer items-center gap-5",
								children: [/* @__PURE__ */ r("input", {
									type: "checkbox",
									className: "size-4 shrink-0 accent-[var(--studio-black)]",
									"aria-label": `选择 ${o}`,
									checked: u,
									disabled: !l || S,
									onChange: () => x(a)
								}), /* @__PURE__ */ i("span", {
									className: "min-w-0 flex-1",
									children: [/* @__PURE__ */ r("span", {
										className: "block break-all text-sm font-semibold",
										children: o
									}), /* @__PURE__ */ i("span", {
										className: "mt-1 block text-xs text-[color:var(--text-muted)]",
										children: [e.version && `v${e.version}`, e.windows.length === 1 && e.instance !== t.instanceId && " · 其他窗口"]
									})]
								})]
							}),
							e.windows.length > 1 && /* @__PURE__ */ i("select", {
								"aria-label": `${o} 的窗口`,
								className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50",
								value: e.instance ?? "",
								disabled: S,
								onChange: (t) => {
									let n = t.currentTarget.value;
									d((t) => ({
										...t,
										[e.key]: n
									})), u && g((t) => t.map((t) => t === a ? P(e.members(n)) : t));
								},
								children: [/* @__PURE__ */ r("option", {
									disabled: !0,
									value: "",
									children: "选择窗口"
								}), e.windows.map((e, n) => /* @__PURE__ */ r("option", {
									value: e,
									title: e,
									children: e === t.instanceId ? "当前窗口" : "窗口 " + (n + 1)
								}, e))]
							}),
							(s || u || f) && /* @__PURE__ */ r(B, {
								tone: c ? "error" : s ? "success" : u ? "warning" : "neutral",
								children: c ? "观察异常" : s ? "调试中" : u ? "准备调试" : "待选择"
							}),
							/* @__PURE__ */ i("button", {
								type: "button",
								disabled: S || !l,
								className: "inline-flex shrink-0 items-center gap-2 rounded-md px-2 py-2 text-[13px] font-medium hover:bg-[var(--studio-selected)] disabled:opacity-50",
								onClick: () => void n.selectMany(e.targets),
								children: ["单独调试", /* @__PURE__ */ r(I, { name: "arrow" })]
							})
						]
					}, e.key);
				})]
			})]
		}), /* @__PURE__ */ i("aside", {
			className: `${a ? "max-h-[45%] flex-wrap items-center p-3" : "w-[32%] flex-col p-6"} flex min-h-0 gap-3 bg-[var(--surface-chrome)]`,
			children: [
				/* @__PURE__ */ i("div", {
					className: "mr-auto flex items-center gap-2",
					children: [
						a ? /* @__PURE__ */ i("button", {
							type: "button",
							"aria-expanded": c,
							className: "text-sm",
							onClick: () => l(!c),
							children: ["联调范围 ", c ? "▾" : "▴"]
						}) : /* @__PURE__ */ i("h3", {
							className: "flex items-center gap-2 text-base font-semibold",
							children: [/* @__PURE__ */ r(I, {
								name: "layers",
								size: 20
							}), "联调范围"]
						}),
						/* @__PURE__ */ i("span", {
							className: "text-xs tabular-nums text-[color:var(--text-muted)]",
							children: [
								"(",
								v.length,
								")"
							]
						}),
						v.length > 0 && /* @__PURE__ */ r("button", {
							type: "button",
							onClick: () => g([]),
							className: "px-2 text-xs text-[color:var(--text-muted)]",
							children: "清空"
						})
					]
				}),
				(!a || c) && /* @__PURE__ */ i("div", {
					className: `${a ? "order-last max-h-24 w-full" : "flex-1"} min-h-0 space-y-2 overflow-y-auto`,
					children: [!v.length && /* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "勾选插件后会显示在这里。"
					}), v.map((e) => /* @__PURE__ */ i("div", {
						className: "flex min-h-12 items-center gap-2 rounded-lg bg-[var(--surface-card)] px-4 py-2",
						children: [/* @__PURE__ */ r("span", {
							className: "min-w-0 flex-1 break-all text-[13px] font-medium",
							children: e.name
						}), /* @__PURE__ */ r("button", {
							type: "button",
							"aria-label": `移除 ${e.name}`,
							className: "size-7 shrink-0 text-lg text-[color:var(--text-muted)]",
							onClick: () => x(e.selection),
							children: "×"
						})]
					}, e.key))]
				}),
				/* @__PURE__ */ i(re, {
					disabled: !v.length || S,
					onClick: () => void n.selectMany(v.flatMap((e) => e.targets)),
					children: [
						/* @__PURE__ */ r(I, { name: "play" }),
						"开始调试 (",
						v.length,
						")"
					]
				})
			]
		})]
	});
}
function we({ state: e, controller: t }) {
	let n = o(e.overview), a = o(n.page), l = s(o(e.inspection).slot_catalog), u = s(o(e.inspection).mount_catalog), d = s(n.nodes).length ? s(n.nodes) : [...l.map((e) => ({
		kind: "slot",
		catalog: e
	})), ...u.map((e) => ({
		kind: "mount",
		catalog: e
	}))];
	return /* @__PURE__ */ i("section", {
		className: "space-y-3",
		children: [
			/* @__PURE__ */ i("div", {
				className: "flex flex-wrap items-center gap-2",
				children: [/* @__PURE__ */ r("h2", {
					className: "mr-auto text-[15px] font-semibold",
					children: "公开槽位、路由与挂载目录"
				}), /* @__PURE__ */ r(q, {
					disabled: !e.sessionId || e.stale || !!e.busy,
					onClick: () => void t.overview(),
					children: "读取目录"
				})]
			}),
			/* @__PURE__ */ r("p", {
				className: "rounded-md bg-[var(--muted)] p-3 text-[13px] text-[color:var(--text-muted)]",
				children: "目录证据 catalog-only。槽位可用于公开贡献；路由仅作宿主明确允许的导航；未实例化条目不推导 DOM。"
			}),
			d.length ? /* @__PURE__ */ r("div", {
				className: "space-y-2",
				children: d.map((n, a) => {
					let s = o(n), l = o(s.catalog), u = c(l.id) || c(l.path) || c(l.contribution_id) || `条目 ${a + 1}`;
					return /* @__PURE__ */ i("article", {
						className: "rounded-lg border border-[var(--hairline)] p-3",
						children: [
							/* @__PURE__ */ i("div", {
								className: "flex flex-wrap items-center gap-2",
								children: [/* @__PURE__ */ r(J, { children: c(s.kind, "目录") }), /* @__PURE__ */ r("strong", {
									className: "break-all text-sm",
									children: c(l.label) || u
								})]
							}),
							/* @__PURE__ */ i("p", {
								className: "my-2 break-all text-xs text-[color:var(--text-muted)]",
								children: [
									u,
									" · ",
									l.mounted === !0 || l.mounted_by_target === !0 ? "当次证据：已挂载" : l.instantiated === !0 ? "已实例化" : "未观测到实例化",
									l.slot_id === null ? " · 非插入槽位" : ""
								]
							}),
							s.kind === "route" && c(l.path) && /* @__PURE__ */ r(Te, {
								path: c(l.path),
								controller: t,
								disabled: e.stale || !!e.busy
							}),
							/* @__PURE__ */ r(X, {
								value: l,
								label: "目录证据"
							})
						]
					}, `${c(s.kind)}:${u}:${a}`);
				})
			}) : /* @__PURE__ */ r(Z, {
				title: "尚未读取公开目录",
				children: "先选择目标并读取目录。普通 DOM 节点与面板不自动成为插入槽位。"
			}),
			typeof a.total == "number" && /* @__PURE__ */ i("p", {
				className: "text-xs text-[color:var(--text-muted)]",
				children: [
					"目录总数 ",
					a.total,
					" · ",
					typeof a.nextOffset == "number" ? "仍有后续分页" : "当前目录页已到末尾"
				]
			}),
			typeof a.nextOffset == "number" && /* @__PURE__ */ r(q, {
				disabled: e.stale || !!e.busy,
				onClick: () => void t.overview(Number(a.nextOffset)),
				children: "下一页目录"
			})
		]
	});
}
function Te({ path: t, controller: n, disabled: a }) {
	let [o, s] = e.useState(!1);
	return /* @__PURE__ */ i("div", {
		className: "my-2 flex flex-wrap items-center gap-2",
		children: [/* @__PURE__ */ i("label", {
			className: "text-[13px]",
			children: [/* @__PURE__ */ r("input", {
				type: "checkbox",
				checked: o,
				onChange: (e) => s(e.currentTarget.checked),
				className: "mr-2 accent-[var(--primary)]"
			}), "确认导航到此公开路由"]
		}), /* @__PURE__ */ r(q, {
			disabled: a || !o,
			onClick: () => {
				n.navigate(t, o), s(!1);
			},
			children: "导航"
		})]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/schema.ts
function Ee(e, t = 0) {
	let n = o(e);
	if (n.default !== void 0) return u(n.default);
	if (n.const !== void 0) return u(n.const);
	if (s(n.enum).length) return u(s(n.enum)[0]);
	if (t > 12) return null;
	if (n.type === "object" || n.properties) {
		let e = new Set(s(n.required));
		return Object.fromEntries(Object.entries(o(n.properties)).filter(([t, n]) => e.has(t) || o(n).default !== void 0).map(([e, n]) => [e, Ee(u(n), t + 1)]));
	}
	return n.type === "array" ? [] : n.type === "boolean" ? !1 : n.type === "number" || n.type === "integer" ? typeof n.minimum == "number" ? n.minimum : 0 : n.type === "null" ? null : n.type === "string" ? "" : {};
}
function De(e, t, n = "输入", r = 0) {
	if (t === !1) return [`${n}不接受任何值`];
	if (r > 32) return [`${n}模式嵌套过深，请使用简化参数`];
	let i = o(t), a = [];
	Array.isArray(i.enum) && !i.enum.some((t) => JSON.stringify(t) === JSON.stringify(e)) && a.push(`${n}必须来自枚举`), i.const !== void 0 && JSON.stringify(i.const) !== JSON.stringify(e) && a.push(`${n}必须符合固定值`);
	let c = Array.isArray(i.type) ? i.type : typeof i.type == "string" ? [i.type] : [];
	if (c.length && !c.some((t) => t === "null" ? e === null : t === "array" ? Array.isArray(e) : t === "object" ? b(e) : t === "integer" ? typeof e == "number" && Number.isInteger(e) : typeof e === t)) return [`${n}类型应为 ${c.join(" / ")}`];
	if (b(e)) {
		let t = o(i.properties);
		for (let t of s(i.required)) typeof t == "string" && !(t in e) && a.push(`${n}.${t}为必填项`);
		for (let [o, s] of Object.entries(e)) t[o] === void 0 ? i.additionalProperties === !1 && a.push(`${n}.${o}不允许额外字段`) : a.push(...De(s, u(t[o]), `${n}.${o}`, r + 1));
	}
	return Array.isArray(e) && (typeof i.minItems == "number" && e.length < i.minItems && a.push(`${n}条目不足`), typeof i.maxItems == "number" && e.length > i.maxItems && a.push(`${n}条目过多`), i.items !== void 0 && e.forEach((e, t) => a.push(...De(e, u(i.items), `${n}[${t}]`, r + 1)))), typeof e == "number" && (typeof i.minimum == "number" && e < i.minimum && a.push(`${n}小于 ${i.minimum}`), typeof i.maximum == "number" && e > i.maximum && a.push(`${n}大于 ${i.maximum}`)), typeof e == "string" && (typeof i.minLength == "number" && [...e].length < i.minLength && a.push(`${n}长度不足`), typeof i.maxLength == "number" && [...e].length > i.maxLength && a.push(`${n}长度超限`)), a;
}
function Oe(e) {
	let t = o(e);
	return !t.$ref && !t.anyOf && !t.oneOf && !t.allOf && (t.type === "object" || t.properties !== void 0);
}
var ke = (e) => c(o(e).title) || c(o(e).description);
//#endregion
//#region ../examples/browser-debugger/src/invoke-view.tsx
function Ae({ value: t, onChange: n, onError: i, label: a }) {
	let [o, s] = e.useState(JSON.stringify(t, null, 2));
	return /* @__PURE__ */ r("textarea", {
		"aria-label": a,
		className: `${K} min-h-28 w-full font-mono`,
		value: o,
		onChange: (e) => {
			s(e.currentTarget.value);
			try {
				n(d(e.currentTarget.value)), i("");
			} catch (e) {
				i(e instanceof Error ? e.message : "JSON 无效");
			}
		}
	});
}
function je({ name: t, schema: n, value: a, required: l, onChange: u, onError: f }) {
	let p = o(n), m = s(p.enum), h = c(p.type), g = e.useId();
	return /* @__PURE__ */ i("div", {
		className: "space-y-1",
		children: [
			/* @__PURE__ */ i("label", {
				htmlFor: g,
				className: "flex items-center gap-2 text-[13px] font-medium",
				children: [
					ke(n) || t,
					/* @__PURE__ */ r("code", {
						className: "text-xs text-[color:var(--text-muted)]",
						children: t
					}),
					l && /* @__PURE__ */ r("span", {
						className: "text-[color:var(--warning)]",
						children: "必填"
					}),
					!l && /* @__PURE__ */ r("input", {
						"aria-label": `填写 ${t}`,
						type: "checkbox",
						className: "accent-[var(--primary)]",
						checked: a !== void 0,
						onChange: (e) => {
							u(e.currentTarget.checked ? Ee(n) : void 0), f("");
						}
					})
				]
			}),
			a !== void 0 && (m.length ? /* @__PURE__ */ r("select", {
				id: g,
				className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50 w-full",
				value: JSON.stringify(a),
				onChange: (e) => u(d(e.currentTarget.value)),
				children: m.map((e, t) => /* @__PURE__ */ r("option", {
					value: JSON.stringify(e),
					children: typeof e == "string" ? e : JSON.stringify(e)
				}, t))
			}) : h === "boolean" ? /* @__PURE__ */ r(Y, {
				checked: a === !0,
				onChange: u,
				children: "启用"
			}) : h === "number" || h === "integer" ? /* @__PURE__ */ r("input", {
				id: g,
				type: "number",
				className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50 w-full",
				value: typeof a == "number" ? a : "",
				min: typeof p.minimum == "number" ? p.minimum : void 0,
				max: typeof p.maximum == "number" ? p.maximum : void 0,
				step: h === "integer" ? 1 : "any",
				onChange: (e) => {
					let n = e.currentTarget.valueAsNumber;
					Number.isFinite(n) ? (u(n), f("")) : f(`${t}需要有效数字`);
				}
			}) : h === "string" ? /* @__PURE__ */ r("input", {
				id: g,
				className: "min-w-0 rounded-md border border-[var(--input)] bg-[var(--surface-card)] px-2 py-1.5 text-[13px] text-[color:var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50 w-full",
				value: typeof a == "string" ? a : "",
				onChange: (e) => u(e.currentTarget.value)
			}) : /* @__PURE__ */ r(Ae, {
				label: `${t} JSON`,
				value: a,
				onChange: u,
				onError: f
			}, t)),
			c(p.description) && /* @__PURE__ */ r("p", {
				className: "text-xs text-[color:var(--text-muted)]",
				children: c(p.description)
			})
		]
	});
}
function Me({ state: t, controller: a }) {
	let [c, l] = e.useState(""), d = t.entries.find((e) => e.key === c), [f, p] = e.useState({}), [m, h] = e.useState(!1), [g, _] = e.useState({}), [v, y] = e.useState(!1), [x, S] = e.useState(!1), [C, w] = e.useState(!1);
	e.useEffect(() => {
		l(""), y(!1), S(!1), w(!1);
	}, [t.sessionId]);
	let T = (e) => {
		p(e), y(!1), S(!1);
	}, E = d ? [...Object.values(g).filter(Boolean), ...De(f, d.schema)] : [], D = o(o(d?.schema).properties), O = s(o(d?.schema).required);
	function k(e) {
		let n = t.entries.find((t) => t.key === e);
		l(e), p(n ? Ee(n.schema) : {}), h(n ? !Oe(n.schema) : !1), _({}), y(!1), S(!1), w(!1);
	}
	return /* @__PURE__ */ i("section", {
		className: "space-y-4",
		children: [
			/* @__PURE__ */ r("h2", {
				className: "text-[15px] font-semibold",
				children: "试调用公开入口"
			}),
			/* @__PURE__ */ r("p", {
				className: "rounded-md bg-[var(--warning)]/10 p-3 text-[13px] text-[color:var(--warning)]",
				children: "调用可能间接影响设备或外部资源。每次提交都需要两项确认，取消等待不代表停止执行；未知结果不自动重试。"
			}),
			t.entries.length ? /* @__PURE__ */ i(n, { children: [/* @__PURE__ */ i("label", {
				className: "block text-[13px]",
				children: ["当前插件公开目录", /* @__PURE__ */ i("select", {
					"aria-label": "试调用入口",
					className: `${K} mt-1 w-full`,
					value: c,
					onChange: (e) => k(e.currentTarget.value),
					children: [/* @__PURE__ */ r("option", {
						value: "",
						children: "请明确选择调用入口"
					}), t.entries.map((e) => /* @__PURE__ */ i("option", {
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
			}), d && /* @__PURE__ */ i("div", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ i("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [/* @__PURE__ */ r(J, { children: d.kind }), /* @__PURE__ */ i("code", {
							className: "break-all text-xs",
							children: [d.id, d.version ? ` @ ${d.version}` : ""]
						})]
					}),
					d.reason && /* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: d.reason
					}),
					Oe(d.schema) && /* @__PURE__ */ r(Y, {
						checked: m,
						onChange: (e) => {
							h(e), _({}), y(!1), S(!1);
						},
						children: "改用完整 JSON 输入"
					}),
					!m && Oe(d.schema) && b(f) ? /* @__PURE__ */ r("div", {
						className: "grid grid-cols-2 gap-3 max-[700px]:grid-cols-1",
						children: Object.entries(D).map(([e, t]) => /* @__PURE__ */ r(je, {
							name: e,
							schema: u(t),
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
					}) : /* @__PURE__ */ r(Ae, {
						label: "调用输入 JSON",
						value: f,
						onChange: T,
						onError: (e) => _({ input: e })
					}, `${c}:${m}`),
					/* @__PURE__ */ r("p", {
						className: "text-xs text-[color:var(--text-muted)]",
						children: "表单依据 catalog 输入模式。复杂引用、组合条件与正则最终由原服务验证，原准入与错误保留。"
					}),
					E.length > 0 && /* @__PURE__ */ r("ul", {
						role: "alert",
						className: "list-inside list-disc text-[13px] text-[color:var(--destructive)]",
						children: E.map((e, t) => /* @__PURE__ */ r("li", { children: e }, t))
					}),
					(d.ownerKind ?? t.target?.kind) === "browser" && /* @__PURE__ */ r(Y, {
						checked: C,
						onChange: (e) => {
							w(e), y(!1), S(!1);
						},
						children: "本次包含脱敏结果正文（默认仅元数据）"
					}),
					/* @__PURE__ */ r(Y, {
						checked: v,
						onChange: y,
						children: "确认调用当前插件、代次和入口，参数已核对"
					}),
					/* @__PURE__ */ r(Y, {
						checked: x,
						onChange: S,
						children: "允许未知副作用，可能影响设备或外部资源"
					}),
					/* @__PURE__ */ r(q, {
						primary: !0,
						disabled: !!t.busy || t.stale || !t.connected || !d.available || !v || !x || E.length > 0,
						onClick: () => {
							a.invoke(d, f, v, x, C), y(!1), S(!1);
						},
						children: "执行一次调用"
					}),
					/* @__PURE__ */ r(X, {
						value: d.schema,
						label: "输入模式"
					})
				]
			})] }) : /* @__PURE__ */ r(Z, {
				title: "当前目标没有可试调用的公开入口",
				children: "请先选择目标并刷新检查。服务器操作和服务均沿原任务执行，服务另需精确版本。"
			})
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/report.ts
function Ne(e) {
	let t = e.target;
	if (!t) return [];
	let n = e.observers.find((t) => t.sessionId === e.sessionId);
	return !n || h(n.target) !== h(t) ? [t] : e.observers.filter((e) => A(e.target) === A(t)).map((e) => e.target);
}
function Pe(e) {
	let t = new Set(Ne(e).map(h)), n = e.observers.filter((e) => t.has(h(e.target))), r = e.activity && e.activity.target === null && n.length && e.target ? {
		...e.activity,
		target: e.target,
		nextBefore: Math.max(...n.map((e) => e.nextBefore ?? 0)) || null,
		items: e.activity.items.filter((e) => e.source && t.has(h(e.source)))
	} : e.activity, i = !!(r?.target && e.target && h(r.target) === h(e.target)), a = e.activityDetail, o = i && a && r?.items.some((e) => e.commandId === a.commandId && (!e.source || a.source && h(e.source) === h(a.source)));
	return {
		page: i ? r : null,
		detail: o ? a : null
	};
}
function Fe(e) {
	let t = new Set(Ne(e).map(h));
	return e.events.filter((e) => e.target && t.has(h(e.target)));
}
function Ie(e, t = Date.now()) {
	let n = Pe(e);
	return u({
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
		events: Fe(e),
		activity: n.page,
		activity_detail: n.detail,
		activity_scope: {
			targets: Ne(e),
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
function Le(e, t = Date.now()) {
	let n = e.target, r = Pe(e), i = [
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
		`缓存快照：${e.trees.length}；已加载节点：${e.tree?.nodes.length ?? 0}；事件缓存：${Fe(e).length}。`,
		`最近日志 ID：${$(e.logId ?? "未提供")}`,
		"",
		"## 事件摘要",
		"",
		"| 序号 | 事件 | 代次 |",
		"| --- | --- | --- |"
	];
	for (let t of Fe(e)) i.push(`| ${t.sequence} | ${$(t.label)} | ${$(t.target?.generation ?? "未知")} |`);
	i.push("", "## 调试调用摘要", "", "仅已缓存的公开摘要与选中回执；本次导出没有追加查询或重新执行。", "", `历史范围：${r.page?.retainedOnly ? "仅仍保留记录" : "未取得完整性证明"}；${r.page?.gap ? "存在淘汰缺口" : "未声明淘汰缺口，不代表完整历史"}。`, "", "| 调用 | 来源 | 工具 | 原回执状态 |", "| --- | --- | --- | --- |");
	for (let e of r.page?.items ?? []) i.push(`| ${$(e.commandId)} | ${(e.source ?? n)?.kind === "server" ? "后端" : "前端"} | ${$(e.tool)} | ${$(e.state)} |`);
	if (r.detail) {
		i.push("", `选中回执：${$(r.detail.commandId)}；原状态：${$(r.detail.state)}。`, "", "| 步骤 | 展示名称 | 工具 |", "| --- | --- | --- |");
		for (let e of r.detail.steps) i.push(`| ${$(e.id)} | ${$(e.label ?? e.tool)} | ${$(e.tool)} |`);
	}
	return i.push("", "## 证据范围", "", "仅公开服务和已缓存观测；可能存在未观测、分页或截断。不是完整安装、设备或生产验收报告。", "", "## 公开证据", "", "````json", JSON.stringify(Ie(e, t), null, 2).replace(/````/g, "\\u0060\\u0060\\u0060\\u0060"), "````", ""), i.join("\n");
}
function Re(e) {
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
//#region ../examples/browser-debugger/src/report-pages.ts
function ze(e) {
	let t = o(e), n = o(o(t.report).evidence), r = [];
	for (let e of s(n.cached_trees)) {
		let t = o(e);
		for (let e of s(t.snapshots)) {
			let n = o(e), i = o(n.page);
			r.push({
				rootId: c(t.root_id),
				snapshotId: c(n.id),
				offset: l(i.offset),
				count: s(n.nodes).length
			});
		}
	}
	for (let e of s(t.ui_snapshot_pages)) {
		let t = o(e), n = o(t.tree), i = o(n.page);
		r.push({
			rootId: c(t.root_id),
			snapshotId: c(n.id),
			offset: l(i.offset),
			count: s(n.nodes).length
		});
	}
	for (let e of s(n.snapshot_manifest)) {
		let t = o(e), n = c(t.root_id);
		for (let e of s(t.snapshots)) {
			let t = o(e), i = c(t.id), a = l(t.total), s = 0;
			for (; s < a;) {
				let e = r.find((e) => e.rootId === n && e.snapshotId === i && e.offset === s && e.count > 0);
				if (!e) return {
					rootId: n,
					snapshotId: i,
					offset: s
				};
				s += e.count;
			}
		}
	}
	return null;
}
//#endregion
//#region ../examples/browser-debugger/src/report-view.tsx
function Be({ state: t, controller: n, context: a }) {
	let [l, u] = e.useState(!1), [d, f] = e.useState(!1), [p, m] = e.useState(""), h = e.useRef(null), g = e.useRef(null), _ = e.useRef(new AbortController());
	e.useEffect(() => {
		let e = _.current;
		return () => {
			e.abort(), g.current?.dispose();
		};
	}, []), e.useEffect(() => u(!1), [t.target?.pluginId, t.target?.generation]);
	function v(e) {
		let n = h.current?.ownerDocument;
		if (n) try {
			g.current ??= Re(n);
			let r = e === "json" ? JSON.stringify(Ie(t), null, 2) : Le(t);
			g.current.save(new Blob([r], { type: e === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8" }), `deviceforge-debugger-${t.target?.pluginId ?? "snapshot"}-${Date.now()}.${e === "json" ? "json" : "md"}`), m("已请求浏览器下载当前公开证据，未自动采集新快照。");
		} catch (e) {
			m(e instanceof Error ? e.message : "下载失败");
		}
	}
	let y = o(o(o(t.report).artifact).metadata);
	async function b() {
		let e = c(y.id), t = h.current?.ownerDocument;
		if (a.artifacts && e && t) try {
			let n = AbortSignal.any([
				a.signal,
				_.current.signal,
				AbortSignal.timeout(15e3)
			]), r = await a.artifacts.download(e, n);
			n.throwIfAborted(), g.current ??= Re(t), g.current.save(r.data, c(y.filename, `debugger-report-${e}.json`)), m("已通过公开产物接口请求下载。");
		} catch (e) {
			_.current.signal.aborted || m(e instanceof Error ? e.message : "报告产物下载失败");
		}
	}
	let x = o(t.installation);
	return /* @__PURE__ */ i("div", {
		ref: h,
		className: "space-y-4",
		children: [
			/* @__PURE__ */ i("section", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ r("h2", {
						className: "text-[15px] font-semibold",
						children: "调试报告"
					}),
					/* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "报告汇总当前目标的公开元数据与已缓存快照，不自动采集 UI、不执行命令。断线仍可下载带过期标记的本地缓存。"
					}),
					/* @__PURE__ */ i("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [/* @__PURE__ */ r(J, {
							warning: t.stale,
							children: t.stale ? "缓存已过期" : "最近公开证据"
						}), /* @__PURE__ */ i("span", {
							className: "text-[13px]",
							children: [t.trees.length, " 个缓存快照"]
						})]
					}),
					/* @__PURE__ */ r(Y, {
						checked: d,
						onChange: f,
						children: "请求宿主持久报告产物（以实际返回 artifact 为准）"
					}),
					/* @__PURE__ */ i("div", {
						className: "flex flex-wrap gap-2",
						children: [
							/* @__PURE__ */ r(q, {
								disabled: !t.sessionId || t.stale || !!t.busy,
								onClick: () => void n.report(d, "json"),
								children: "汇总公开报告"
							}),
							/* @__PURE__ */ r(q, {
								disabled: !t.target,
								onClick: () => v("json"),
								children: "下载 JSON"
							}),
							/* @__PURE__ */ r(q, {
								disabled: !t.target,
								onClick: () => v("markdown"),
								children: "下载 Markdown"
							}),
							c(y.id) && /* @__PURE__ */ r(q, {
								disabled: !a.artifacts,
								onClick: () => void b(),
								children: "下载宿主报告产物"
							})
						]
					}),
					c(y.id) && /* @__PURE__ */ i("dl", { children: [/* @__PURE__ */ r(Q, {
						label: "持久产物",
						children: /* @__PURE__ */ r("code", { children: c(y.id) })
					}), /* @__PURE__ */ r(Q, {
						label: "文件",
						children: c(y.filename, "宿主未提供文件名")
					})] }),
					ze(t.report) && /* @__PURE__ */ i("div", {
						className: "flex flex-wrap items-center gap-2",
						children: [/* @__PURE__ */ r("p", {
							className: "text-[13px] text-[color:var(--warning)]",
							children: "报告仍有缓存快照页尚未加载；本地下载会如实保留当前完整性。"
						}), /* @__PURE__ */ r(q, {
							disabled: t.stale || !!t.busy,
							onClick: () => void n.reportNext(),
							children: "读取报告下一页"
						})]
					}),
					t.report !== null && /* @__PURE__ */ r(X, {
						value: t.report,
						label: "报告证据与快照清单"
					}),
					/* @__PURE__ */ r("p", {
						role: "status",
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: p
					}),
					/* @__PURE__ */ r(ge, { value: t.logId })
				]
			}),
			/* @__PURE__ */ i("section", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ r("h2", {
						className: "text-[15px] font-semibold",
						children: "安装组件与运行修订"
					}),
					/* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "只读查询部署与当前运行代次。旧独立包缺少摘要时显示未知，不用文件名或版本推断运行代码已经更新。"
					}),
					/* @__PURE__ */ r(q, {
						disabled: !!t.busy,
						onClick: () => void n.installation(),
						children: "查询安装与修订"
					}),
					t.installation !== null && /* @__PURE__ */ i("div", {
						className: "space-y-3",
						children: [
							s(x.installations).map((e, t) => {
								let n = o(e);
								return /* @__PURE__ */ i("article", {
									className: "rounded-md border border-[var(--hairline)] p-3",
									children: [
										/* @__PURE__ */ i("h3", {
											className: "break-all text-sm font-medium",
											children: [
												c(n.name, "未命名插件"),
												" · ",
												c(n.version)
											]
										}),
										/* @__PURE__ */ i("p", {
											className: "my-2 break-all text-xs text-[color:var(--text-muted)]",
											children: [
												"安装修订 ",
												c(n.revision, "未知"),
												" · ",
												c(n.status)
											]
										}),
										s(n.components).map((e, t) => {
											let n = o(e);
											return /* @__PURE__ */ i("div", {
												className: "flex flex-wrap items-center gap-2 border-t border-[var(--hairline)] py-2 text-[13px]",
												children: [
													/* @__PURE__ */ r("code", {
														className: "break-all",
														children: c(n.id)
													}),
													/* @__PURE__ */ r(J, { children: c(n.kind) }),
													/* @__PURE__ */ r(J, {
														warning: n.build_state !== "current",
														children: n.build_state === "current" ? "运行修订已核对" : n.build_state === "refresh_required" ? "需更新运行实例" : "尚未观测构建"
													}),
													/* @__PURE__ */ i("span", {
														className: "break-all text-xs text-[color:var(--text-muted)]",
														children: [
															"运行代次 ",
															c(n.running_generation, "未知"),
															" · 运行修订 ",
															c(n.running_revision, "未知")
														]
													})
												]
											}, t);
										})
									]
								}, t);
							}),
							s(x.standalone).map((e, t) => {
								let n = o(e);
								return /* @__PURE__ */ i("article", {
									className: "space-y-1 rounded-md border border-[var(--hairline)] p-3 text-[13px]",
									children: [/* @__PURE__ */ i("p", {
										className: "break-all font-medium",
										children: [
											c(n.id),
											" · ",
											c(n.kind),
											" · ",
											c(n.version)
										]
									}), /* @__PURE__ */ i("p", {
										className: "text-[color:var(--text-muted)]",
										children: [
											"部署摘要：",
											c(n.digest, "未知"),
											" · ",
											c(n.digest_status, "宿主未观测")
										]
									})]
								}, t);
							}),
							!s(x.installations).length && !s(x.standalone).length && /* @__PURE__ */ r(Z, { title: "未查询到已安装组件" }),
							/* @__PURE__ */ r("p", {
								className: "text-[13px] text-[color:var(--text-muted)]",
								children: c(x.note)
							}),
							/* @__PURE__ */ r(X, {
								value: x.running,
								label: "当前运行代次清单"
							})
						]
					})
				]
			}),
			/* @__PURE__ */ i("section", {
				className: "space-y-3 rounded-lg border border-[var(--hairline)] p-4",
				children: [
					/* @__PURE__ */ r("h2", {
						className: "text-[15px] font-semibold",
						children: "重载当前运行实例"
					}),
					/* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--warning)]",
						children: "重载当前浏览器插件运行实例会卸载其界面与资源。取消等待可能留下未确认结果，请先查询，不自动重复重载。"
					}),
					/* @__PURE__ */ i("p", {
						className: "break-all text-[13px]",
						children: [
							"选定：",
							t.target?.kind === "server" ? "后端" : "前端",
							" · ",
							/* @__PURE__ */ r("code", { children: t.target ? j(t.target) : "未选择" }),
							" · 代次 ",
							/* @__PURE__ */ r("code", { children: t.target?.generation ?? "未知" })
						]
					}),
					/* @__PURE__ */ r(Y, {
						checked: l,
						onChange: u,
						children: "确认只重载上述插件和代次，随后核对新代次"
					}),
					/* @__PURE__ */ r(q, {
						disabled: !t.sessionId || t.stale || !!t.busy || !l,
						onClick: () => {
							n.reload(l), u(!1);
						},
						children: "重载此插件一次"
					})
				]
			})
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/activity-presentation.ts
var Ve = {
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
}, He = (e) => Ve[e] ?? "调试调用";
function Ue(e, t) {
	let n = t?.commandId === e.commandId ? t : e, r = e.steps.find((t) => t.tool === e.tool), i = e.tool === "automation_run" ? He(e.tool) : r?.label || He(e.tool), a = e.tool === "automation_run" ? `${e.steps.length} 个步骤` : r?.id || He(e.tool), s = "调用已返回", c = "neutral";
	if (n.state === "queued" || n.state === "delivered" ? s = "等待回执" : n.state === "failed" ? (s = "调用失败", c = "error") : n.state === "succeeded" ? e.tool === "invoke" ? s = "已提交" : e.tool === "ui_action" ? (s = "已派发", c = "warning") : e.tool === "data_read" && (s = "已读取") : (s = "结果未确认", c = "warning"), t?.commandId === e.commandId) {
		let e = o(t.response), n = t.tool === "invoke" && t.state === "succeeded" ? We(e) : null;
		if (n) s = n.status, c = n.tone;
		else if (t.state === "succeeded" && t.tool === "ui_assert") {
			let e = Ke(u(t))[0];
			e && (s = e.status, c = e.tone);
		} else t.state === "succeeded" && t.tool === "data_write" && (s = typeof e.revision == "string" && Object.hasOwn(e, "value") ? "已保存" : "保存待核对");
	}
	return {
		label: i,
		subtitle: a,
		status: s,
		tone: c
	};
}
function We(e) {
	let t = c(e.job_id);
	if (e.result_in_original_job !== !0 || !t) return null;
	let n = o(e.job), r = c(n.id) === t, i = r && c(n.log_id) || null;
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
		}[c(n.status)] ?? {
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
function Ge(e, t = !1) {
	let n = o(e), r = o(n.result), i = o(n.error ?? r.error), a = c(n.tool), s = c(n.status), l = "调用完成", d = "neutral", f = c(r.reason) || c(i.message) || (s === "failed" ? c(r.message) : ""), p = a === "invoke" ? We(r) : null;
	return t ? (l = "等待最终回执", f = "整段计划仍在执行，暂未取得此步骤的最终结果。") : s === "skipped" ? l = "未执行" : /indeterminate|unconfirmed|cancelled/.test(s) ? (l = "结果未确认", d = "warning") : s === "failed" ? (l = "执行失败", d = "error") : s === "succeeded" ? a === "ui_assert" ? r.status === "passed" ? (l = "页面检查通过", d = "success") : r.status === "failed" ? (l = "页面检查未通过", d = "error") : (l = "无法判定", d = "warning") : a === "data_read" ? l = "已读取" : a === "data_write" ? l = typeof r.revision == "string" && Object.hasOwn(r, "value") ? "已保存并回读" : "保存结果待核对" : p ? (l = p.status, d = p.tone, f = p.detail) : (a === "ui_action" || a === "invoke") && (l = "已派发，业务结果未确认", f ||= "调用回执不代表业务操作完成，请通过明确检查核对实际状态。") : (l = "结果未知", d = "warning"), {
		id: c(n.id),
		label: c(n.label) || He(a),
		tool: a,
		status: l,
		tone: d,
		result: u(n.result ?? null),
		detail: f,
		logId: p?.logId || c(n.log_id) || c(r.logId) || c(r.log_id) || c(i.log_id) || null
	};
}
function Ke(e) {
	let t = o(e), n = o(t.response), r = t.state === "queued" || t.state === "delivered";
	if (t.tool === "automation_run") {
		let e = s(n.steps);
		return (e.length ? e : s(t.steps)).map((e) => Ge(u(e), r));
	}
	if (!c(t.commandId)) return [];
	let i = s(t.steps).map(o).find((e) => e.tool === t.tool);
	return [Ge({
		id: c(t.commandId),
		tool: c(t.tool),
		label: c(i?.label),
		status: t.state === "succeeded" ? "succeeded" : t.state === "failed" ? "failed" : "indeterminate",
		result: u(t.response ?? null)
	}, r)];
}
//#endregion
//#region ../examples/browser-debugger/src/activity-details.tsx
var qe = {
	neutral: "text-[color:var(--text-muted)]",
	success: "text-[color:var(--success)]",
	warning: "text-[color:var(--warning)]",
	error: "text-[color:var(--destructive)]"
};
function Je({ item: t, state: a, controller: s, compact: l, onData: d, onDetails: f, onLogs: p }) {
	let m = t.source ?? a.target, g = m && a.target && A(m) === A(a.target), _ = m && a.observers.find((e) => h(e.target) === h(m)), [v, y] = e.useState(""), b = a.activityDetail?.commandId === t.commandId ? a.activityDetail : null, x = Ue(t, b), S = b?.state === "queued" || b?.state === "delivered", C = b ? Ke(u(b)) : [], w = C.find((e) => e.id === v) ?? C.find((e) => e.tone === "error") ?? C.at(-1), T = o(b?.response), E = T.result_in_original_job === !0 ? c(T.job_id) : "", D = a.activityDetailState === "loading" && !b, O = a.activityDetailState === "failed" && !b, k = !!_ || a.connected && !a.stale, M = !!_?.issue || (g ? a.stale : !_), N = !(!b || !/unconfirmed/.test(b.state) && T.status !== "indeterminate" && T.status !== "cancelled");
	return /* @__PURE__ */ i("section", {
		"aria-label": "当前调用详情",
		"aria-busy": D,
		className: `min-w-0 ${l ? "px-4 pb-4 pt-1" : "space-y-5 px-6 pb-6"}`,
		children: [
			!l && /* @__PURE__ */ i(n, { children: [
				/* @__PURE__ */ i("div", {
					className: "flex flex-wrap items-center gap-3 break-all text-xs text-[color:var(--text-muted)]",
					children: [
						"#",
						t.sequence,
						m && /* @__PURE__ */ i(n, { children: [/* @__PURE__ */ r(pe, { kind: m.kind }), j(m)] })
					]
				}),
				/* @__PURE__ */ i("div", {
					className: "flex flex-wrap items-start gap-3",
					children: [/* @__PURE__ */ r("h3", {
						className: "mr-auto min-w-0 break-words text-xl font-semibold text-[color:var(--foreground)]",
						children: x.label
					}), /* @__PURE__ */ i(B, {
						tone: x.tone,
						children: [M ? "最后观测 · " : "", x.status]
					})]
				}),
				x.subtitle && /* @__PURE__ */ r("p", {
					className: "break-all font-mono text-xs leading-relaxed text-[color:var(--text-muted)]",
					children: x.subtitle
				})
			] }),
			!g && _ && /* @__PURE__ */ r(q, {
				soft: !0,
				disabled: !!a.busy,
				onClick: () => void s.activatePlugin(A(_.target)),
				children: "将此插件设为操作插件"
			}),
			D ? /* @__PURE__ */ r("div", {
				role: "status",
				className: "rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]",
				children: "正在读取这条调用"
			}) : O ? /* @__PURE__ */ i("div", {
				className: "space-y-3 rounded-lg bg-[var(--destructive)]/5 p-5 text-sm text-[color:var(--destructive)]",
				children: [/* @__PURE__ */ r("p", { children: "这条调用的详情暂未读取。" }), /* @__PURE__ */ r(q, {
					disabled: !k,
					onClick: () => void s.selectActivity(t.commandId),
					children: "重新读取调用"
				})]
			}) : b ? /* @__PURE__ */ i(n, { children: [
				b.tool === "automation_run" && /* @__PURE__ */ r("div", {
					className: `${l ? "mb-3" : "mb-4"} space-y-1`,
					"aria-label": "当前计划步骤",
					children: S ? /* @__PURE__ */ r("p", {
						className: "rounded-lg bg-[var(--muted)] px-4 py-4 text-sm text-[color:var(--text-muted)]",
						children: "计划执行中，等待最终回执。"
					}) : C.map((e, t) => /* @__PURE__ */ i("button", {
						type: "button",
						"aria-pressed": w?.id === e.id,
						onClick: () => y(e.id),
						className: `${w?.id === e.id ? "border-[var(--hairline-strong)] bg-[var(--studio-selected)]" : "border-[var(--hairline)] bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]"} ${l ? "min-h-8 px-2 py-1.5 text-xs" : "min-h-12 px-4 py-3 text-[13px]"} flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-md border text-left`,
						children: [
							/* @__PURE__ */ r("span", {
								className: "font-mono text-xs text-[color:var(--text-faint)]",
								children: String(t + 1).padStart(2, "0")
							}),
							/* @__PURE__ */ r("span", {
								className: "mr-auto min-w-0 break-words font-medium",
								children: e.label
							}),
							/* @__PURE__ */ r("span", {
								className: `shrink-0 text-xs ${qe[e.tone]}`,
								children: e.status
							})
						]
					}, e.id || t))
				}),
				!S && /* @__PURE__ */ i("div", {
					className: `${l ? "space-y-2 p-3" : "space-y-4 p-5"} rounded-lg ${w?.tone === "error" || x.tone === "error" ? "bg-[var(--destructive)]/5" : "bg-[var(--muted)]"}`,
					children: [
						/* @__PURE__ */ r("h4", {
							className: `${l ? "text-[13px]" : "text-base"} font-semibold ${qe[w?.tone ?? "neutral"]}`,
							children: M ? "最后观测内容" : w?.status ?? "调用已返回"
						}),
						/* @__PURE__ */ r("p", {
							className: `break-words ${l ? "text-xs" : "text-[13px]"} leading-relaxed text-[color:var(--text-muted)]`,
							children: M ? "当前状态尚未确认。重新连接只恢复观察，不会自动重放先前动作。" : w?.detail || (x.tone === "error" ? "本次调用失败，可展开公开回执查看原因。" : E ? "完整业务结果仍以原任务为准。" : "已收到调用回执，可展开公开证据核对结果。")
						}),
						E && /* @__PURE__ */ i("div", {
							className: "space-y-2 text-xs text-[color:var(--text-muted)]",
							children: [/* @__PURE__ */ r("span", { children: "原任务" }), /* @__PURE__ */ r("div", { children: /* @__PURE__ */ r(ge, {
								value: E,
								label: "复制 Job ID"
							}) })]
						}),
						w?.logId && /* @__PURE__ */ i("div", {
							className: "flex flex-wrap items-center gap-2",
							children: [p && /* @__PURE__ */ r(q, {
								disabled: !!a.busy,
								onClick: () => p(w.logId),
								children: "查看关联日志"
							}), /* @__PURE__ */ r(ge, { value: w.logId })]
						})
					]
				}),
				/* @__PURE__ */ i("div", {
					className: "flex flex-wrap items-center gap-3 py-2 text-xs text-[color:var(--text-muted)]",
					children: ["命令 ID ", /* @__PURE__ */ r(ge, {
						value: t.commandId,
						label: "复制命令 ID"
					})]
				}),
				!S && /* @__PURE__ */ r(n, { children: /* @__PURE__ */ i("details", {
					className: "min-w-0 text-xs text-[color:var(--text-muted)]",
					children: [/* @__PURE__ */ r("summary", {
						className: "cursor-pointer font-medium text-[color:var(--studio-action-ink)]",
						children: "公开回执"
					}), /* @__PURE__ */ i("div", {
						className: "mt-3 space-y-3",
						children: [/* @__PURE__ */ r("pre", {
							className: "max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--hairline)] bg-[var(--surface-card)] p-3 text-xs text-[color:var(--foreground)]",
							children: JSON.stringify(w?.result ?? T, null, 2)
						}), /* @__PURE__ */ i("div", {
							className: "flex flex-wrap gap-2",
							children: [
								N && /* @__PURE__ */ r(q, {
									disabled: !k,
									onClick: () => void s.selectActivity(t.commandId),
									children: "查询原命令结果"
								}),
								g && m?.kind === "browser" && /* @__PURE__ */ r(q, {
									disabled: !k,
									onClick: d,
									children: "查看当前数据"
								}),
								g && /* @__PURE__ */ r(q, {
									onClick: f,
									children: "技术详情"
								})
							]
						})]
					})]
				}) }),
				S && b.tool !== "automation_run" && /* @__PURE__ */ r("p", {
					role: "status",
					className: "rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]",
					children: "调用已派发，等待最终回执。"
				})
			] }) : /* @__PURE__ */ r("p", {
				className: "rounded-lg bg-[var(--muted)] p-5 text-sm text-[color:var(--text-muted)]",
				children: "尚未取得这条调用的详情。"
			})
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/activity-view.tsx
function Ye({ state: t, controller: n, narrow: a, onData: o, onInspect: s, onDetails: c, onTargets: l, onLogs: u }) {
	let d = e.useRef(null), f = e.useRef(/* @__PURE__ */ new Map()), p = e.useRef(null), [m, h] = e.useState(null), g = t.activitySelectedId, [_, v] = e.useState(""), [y, b] = e.useState(""), [x, S] = e.useState(""), C = t.activity?.items ?? [], w = y.trim().toLowerCase(), T = e.useMemo(() => C.filter((e) => {
		let n = e.source ?? t.target, r = e.state === "queued" || e.state === "delivered";
		if (x === "pending" && !r || x === "returned" && e.state !== "succeeded" || x === "failed" && e.state !== "failed" || x === "issues" && (r || e.state === "succeeded")) return !1;
		if (!w) return !0;
		let i = Ue(e);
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
	let k = t.observers.filter((e) => e.issue), A = k.map((e) => /* @__PURE__ */ i("p", {
		role: "status",
		className: "break-all px-4 py-1 text-xs text-[color:var(--warning)]",
		children: [
			j(e.target),
			" · ",
			e.target.kind === "server" ? "后端" : "前端",
			" · ",
			e.issue
		]
	}, e.sessionId)), M = t.busy === "读取调试调用" || t.busy === "读取调试调用结果", N = !!t.busy && !M, P = t.connected && !t.stale;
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
		a
	]), e.useEffect(() => h(null), [g, t.target]), t.target ? C.length ? /* @__PURE__ */ i("div", {
		className: `${a ? "flex flex-col" : "grid grid-cols-[minmax(448px,39%)_minmax(0,1fr)]"} min-h-0 flex-1 overflow-hidden`,
		children: [/* @__PURE__ */ i("section", {
			"aria-label": "调试调用记录",
			className: `${a ? "" : "border-r border-[var(--hairline)]"} flex min-h-0 min-w-0 flex-1 flex-col`,
			children: [/* @__PURE__ */ i("header", {
				className: "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-3.5 px-5 py-3.5",
				children: [
					/* @__PURE__ */ r("h2", {
						className: "text-base font-semibold",
						children: "调用记录"
					}),
					/* @__PURE__ */ i("span", {
						className: "mr-auto text-[11px] text-[color:var(--text-faint)]",
						children: [
							E.length,
							E.length !== C.length && " / " + C.length,
							" 条"
						]
					}),
					/* @__PURE__ */ r("button", {
						type: "button",
						disabled: N || !P,
						"aria-pressed": t.activityFollowing,
						onClick: () => {
							h(null), O(), n.followLatestActivity();
						},
						className: `${t.activityNewCount ? "bg-[var(--warning)]/10 text-[color:var(--warning)]" : "bg-[var(--studio-action-soft)] text-[color:var(--studio-action-ink)]"} min-h-8 rounded-md px-2 py-1 text-[11px] disabled:opacity-50`,
						children: t.activityNewCount ? `${t.activityNewCount} 条新记录 · 跟随最新` : "跟随最新"
					}),
					/* @__PURE__ */ i("button", {
						type: "button",
						disabled: !!t.busy || !P,
						onClick: () => void n.refreshActivity(),
						className: "inline-flex min-h-8 items-center gap-2 text-xs text-[color:var(--text-muted)] disabled:opacity-50",
						children: [/* @__PURE__ */ r(I, { name: "refresh" }), "刷新"]
					}),
					/* @__PURE__ */ i("div", {
						className: "flex w-full items-center gap-3.5",
						children: [/* @__PURE__ */ r(H, {
							"aria-label": "搜索调用记录",
							className: "flex-1",
							placeholder: "搜索插件、动作、命令 ID",
							value: y,
							onChange: (e) => b(e.currentTarget.value)
						}), /* @__PURE__ */ i("select", {
							"aria-label": "调用状态",
							value: x,
							className: "h-9 w-[124px] max-w-[45%] shrink-0 rounded-lg bg-[var(--surface-chrome)] px-3 text-[13px] font-medium",
							onChange: (e) => S(e.currentTarget.value),
							children: [
								/* @__PURE__ */ r("option", {
									value: "",
									children: "全部状态"
								}),
								/* @__PURE__ */ r("option", {
									value: "issues",
									children: "异常或未确认"
								}),
								/* @__PURE__ */ r("option", {
									value: "failed",
									children: "调用失败"
								}),
								/* @__PURE__ */ r("option", {
									value: "pending",
									children: "等待回执"
								}),
								/* @__PURE__ */ r("option", {
									value: "returned",
									children: "已返回"
								})
							]
						})]
					}),
					/* @__PURE__ */ r(me, {
						roomy: !0,
						sources: T.map((e) => (e.source ?? t.target)?.kind),
						value: _,
						onChange: v
					})
				]
			}), /* @__PURE__ */ i("div", {
				ref: d,
				onScroll: F,
				className: "min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-[var(--hairline)] pb-4 [overflow-anchor:none]",
				children: [
					A,
					!E.length && /* @__PURE__ */ r(Z, {
						title: "已加载记录中没有匹配项",
						children: /* @__PURE__ */ r(q, {
							onClick: O,
							children: "清除筛选"
						})
					}),
					/* @__PURE__ */ r("ol", {
						className: a ? "space-y-2" : "",
						children: E.map((e) => {
							let s = e.source ?? t.target, l = e.commandId === g, d = l && m !== e.commandId, p = Ue(e, l ? t.activityDetail : null);
							return /* @__PURE__ */ i("li", {
								"data-activity-command": e.commandId,
								ref: (t) => {
									t ? f.current.set(e.commandId, t) : f.current.delete(e.commandId);
								},
								className: `${a ? `overflow-hidden rounded-lg border ${l ? "border-[var(--hairline-strong)]" : "border-[var(--hairline)]"}` : ""}`,
								children: [/* @__PURE__ */ i("button", {
									type: "button",
									"aria-label": `查看第 ${e.sequence} 条调用：${s?.kind === "server" ? "后端" : "前端"} ${p.label} · ${s ? j(s) : ""}`,
									"aria-pressed": l,
									"aria-expanded": a ? d : void 0,
									disabled: N,
									onClick: () => {
										a && l && !t.activityFollowing ? h(d ? e.commandId : null) : (h(null), n.selectActivity(e.commandId));
									},
									className: `${l ? "bg-[var(--studio-selected)] border-l-[var(--studio-black)]" : "bg-[var(--surface-card)] border-l-transparent hover:bg-[var(--surface-hover)]"} flex min-h-[65px] w-full items-start gap-3 border-b border-b-[var(--hairline)] border-l-4 px-4 py-2 text-left focus-visible:-outline-offset-2! disabled:opacity-50`,
									children: [
										/* @__PURE__ */ i("span", {
											className: `${l ? "font-semibold text-[color:var(--foreground)]" : "text-[color:var(--text-faint)]"} mt-0.5 min-w-9 shrink-0 font-mono text-xs`,
											children: ["#", e.sequence]
										}),
										/* @__PURE__ */ i("span", {
											className: "min-w-0 flex-1",
											children: [/* @__PURE__ */ i("span", {
												className: "flex items-start gap-2.5",
												children: [s && /* @__PURE__ */ r(pe, { kind: s.kind }), /* @__PURE__ */ r("span", {
													className: "min-w-0 break-words text-sm font-semibold leading-5",
													children: p.label
												})]
											}), s && /* @__PURE__ */ r("span", {
												className: "mt-1 block truncate text-xs text-[color:var(--text-muted)]",
												title: j(s),
												children: j(s)
											})]
										}),
										/* @__PURE__ */ i("span", {
											className: `mt-0.5 inline-flex max-w-24 shrink-0 items-center gap-1 text-right text-[11px] leading-relaxed ${qe[p.tone]}`,
											children: [p.tone === "error" ? /* @__PURE__ */ r(I, { name: "error" }) : ["queued", "delivered"].includes(e.state) && /* @__PURE__ */ r(I, { name: "pending" }), p.status]
										})
									]
								}), a && d && /* @__PURE__ */ r(Je, {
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
					t.activity?.nextBefore != null && /* @__PURE__ */ r("button", {
						type: "button",
						disabled: !!t.busy || !P,
						onClick: () => void n.refreshActivity(t.activity?.nextBefore ?? void 0),
						className: "mt-4 min-h-9 w-full rounded-md border border-[var(--hairline)] px-3 py-2 text-xs text-[color:var(--studio-action-ink)] hover:bg-[var(--surface-hover)] focus-visible:-outline-offset-2! disabled:opacity-50",
						children: "加载更早记录"
					}),
					t.activity?.gap && /* @__PURE__ */ r("p", {
						className: "mt-3 text-[11px] leading-relaxed text-[color:var(--warning)]",
						children: "记录存在保留缺口，仅显示当前仍留存的调用。"
					})
				]
			})]
		}), !a && /* @__PURE__ */ r("div", {
			className: "min-h-0 min-w-0 overflow-y-auto overscroll-contain pt-5",
			children: D ? /* @__PURE__ */ r(Je, {
				item: D,
				state: t,
				controller: n,
				compact: !1,
				onData: o,
				onDetails: c,
				onLogs: u
			}, D.commandId) : /* @__PURE__ */ r("p", {
				className: "px-6 text-sm text-[color:var(--text-muted)]",
				children: E.length ? "选择左侧记录查看结果。" : "调整筛选条件后查看记录。"
			})
		})]
	}) : /* @__PURE__ */ i("div", {
		className: "flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-6",
		children: [
			/* @__PURE__ */ i("div", {
				className: "flex flex-wrap items-center gap-3",
				children: [/* @__PURE__ */ r("h2", {
					className: "mr-auto text-[15px] font-semibold",
					children: "调用记录"
				}), /* @__PURE__ */ r(q, {
					disabled: !!t.busy || !P,
					onClick: () => void n.refreshActivity(),
					children: "刷新记录"
				})]
			}),
			A,
			/* @__PURE__ */ i("div", {
				className: "flex min-h-64 flex-1 flex-col items-center justify-center gap-4 rounded-xl border border-[var(--hairline)] bg-[var(--muted)] p-6 text-center",
				children: [
					/* @__PURE__ */ r("h3", {
						className: "text-lg font-semibold",
						children: "等待第一条调试调用"
					}),
					/* @__PURE__ */ r("p", {
						className: "max-w-xl text-sm leading-relaxed text-[color:var(--text-muted)]",
						children: k.length ? "请检查上方的连接提示，也可以使用顶部工具。" : "从上方选择工具开始调试，或等待 Agent 调用。"
					}),
					t.target.kind === "browser" && /* @__PURE__ */ i("div", {
						className: "flex flex-wrap justify-center gap-3",
						children: [/* @__PURE__ */ r(q, {
							primary: !0,
							disabled: !P,
							onClick: s,
							children: "在页面上选择"
						}), /* @__PURE__ */ r(q, {
							onClick: o,
							children: "查看数据"
						})]
					})
				]
			})
		]
	}) : /* @__PURE__ */ i(Z, {
		title: "先选择要调试的插件",
		children: [/* @__PURE__ */ r("p", { children: "选择插件 → 让 Agent 调用调试工具 → 在这里查看过程与结果。" }), /* @__PURE__ */ r("div", {
			className: "mt-4",
			children: /* @__PURE__ */ r(q, {
				primary: !0,
				onClick: l,
				children: "选择插件"
			})
		})]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/details-view.tsx
function Xe({ state: e, controller: t, context: n, onInvoke: a, onResize: o }) {
	let s = e.activityDetail?.source, c = !s || e.target && A(s) === A(e.target) ? e.activityDetail : null;
	return /* @__PURE__ */ i("div", {
		className: "space-y-4",
		children: [
			/* @__PURE__ */ r("p", {
				className: "text-sm text-[color:var(--text-muted)]",
				children: "按需展开完整身份、能力和证据。查看历史不会重新执行原操作。"
			}),
			/* @__PURE__ */ i("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ r("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "目标身份与公开登记"
				}), /* @__PURE__ */ i("div", {
					className: "mt-3 space-y-3",
					children: [
						/* @__PURE__ */ i("dl", { children: [
							/* @__PURE__ */ r(Q, {
								label: "插件",
								children: /* @__PURE__ */ r("code", { children: e.target ? j(e.target) : "未选择" })
							}),
							/* @__PURE__ */ r(Q, {
								label: "浏览器实例",
								children: /* @__PURE__ */ r("code", { children: e.target?.instanceId ?? "服务器目标" })
							}),
							/* @__PURE__ */ i(Q, {
								label: "代次",
								children: [/* @__PURE__ */ r("code", { children: e.target?.generation ?? "未提供" }), e.stale ? "（已过期）" : ""]
							}),
							/* @__PURE__ */ i(Q, {
								label: "观察会话",
								children: [
									/* @__PURE__ */ r("code", { children: e.sessionId ?? "未打开" }),
									" · ",
									e.sessionState
								]
							})
						] }),
						/* @__PURE__ */ r(q, {
							disabled: !e.sessionId || e.stale || !!e.busy,
							onClick: () => void t.refreshInspection(),
							children: "刷新公开登记"
						}),
						/* @__PURE__ */ r(ge, { value: e.logId }),
						/* @__PURE__ */ r(X, {
							value: e.inspection,
							label: "登记资源、能力与历史清理告警"
						}),
						!e.sessionCleanupSupported && /* @__PURE__ */ r("p", {
							className: "rounded-lg bg-[var(--warning)]/10 p-3 text-[13px] text-[color:var(--warning)]",
							children: "此宿主缺少会话生命周期登记，请先关闭观察会话再停用调试器。"
						})
					]
				})]
			}),
			/* @__PURE__ */ i("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ r("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "公开能力、槽位与路由"
				}), /* @__PURE__ */ i("div", {
					className: "mt-4 space-y-4",
					children: [/* @__PURE__ */ r(q, {
						disabled: !e.sessionId || e.stale,
						onClick: a,
						children: "调用公开能力"
					}), /* @__PURE__ */ r(we, {
						state: e,
						controller: t
					})]
				})]
			}),
			/* @__PURE__ */ i("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ r("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "报告、安装修订与插件操作"
				}), /* @__PURE__ */ r("div", {
					className: "mt-4",
					children: /* @__PURE__ */ r(Be, {
						state: e,
						controller: t,
						context: n
					}, e.sessionId)
				})]
			}),
			/* @__PURE__ */ i("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ r("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "本次调用完整证据"
				}), /* @__PURE__ */ i("div", {
					className: "mt-3",
					children: [/* @__PURE__ */ r(X, {
						value: c,
						label: "调用与最终回执"
					}), /* @__PURE__ */ r(X, {
						value: e.result,
						label: "最近手动操作结果"
					})]
				})]
			}),
			/* @__PURE__ */ i("details", {
				className: "rounded-xl border border-[var(--hairline)] p-4",
				children: [/* @__PURE__ */ r("summary", {
					className: "cursor-pointer text-sm font-semibold",
					children: "面板设置"
				}), /* @__PURE__ */ i("div", {
					className: "mt-3 space-y-2",
					children: [/* @__PURE__ */ r("p", {
						className: "text-[13px] text-[color:var(--text-muted)]",
						children: "拖动标题栏移动浮窗，拖动右下角改变尺寸。Alt + 方向键移动悬浮球。"
					}), /* @__PURE__ */ r(q, {
						onClick: o,
						children: "使用键盘调整尺寸"
					})]
				})]
			})
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/data-view.tsx
function Ze({ state: t, controller: n, narrow: a }) {
	let [c, l] = e.useState(""), [f, p] = e.useState(""), [m, h] = e.useState(null), [g, _] = e.useState(!1), [v, y] = e.useState({}), [x, S] = e.useState("null"), [C, w] = e.useState(""), T = e.useRef(!0);
	e.useEffect(() => (T.current = !0, () => {
		T.current = !1;
	}), []);
	let E = t.dataSnapshot?.sourceId === c ? t.dataSnapshot : null, D = t.dataSources.find((e) => e.id === c), O = g && E && E.revision !== f, k = t.stale || !t.connected || !!t.busy;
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
		if (!D || !f || !E || O) return;
		let e = t.sessionId;
		await n.writeDataSource(D.id, f, m, !0);
		let r = n.snapshot();
		T.current && r.sessionId === e && !r.error && !r.dataConflict && r.dataSnapshot?.sourceId === c && r.dataSnapshot.revision !== f && (_(!1), p(r.dataSnapshot.revision), h(r.dataSnapshot.value), S(JSON.stringify(r.dataSnapshot.value, null, 2)));
	}
	if (t.target?.kind === "server") return /* @__PURE__ */ r(Z, {
		title: "该插件没有可查看的页面数据",
		children: "可在「调用能力」中查看插件公开的服务和操作。"
	});
	let P = D && E ? [...Object.values(v).filter(Boolean), ...D.schemaComplete ? De(m, D.schema) : []] : [], F = D?.applyPolicy === "next_invocation" ? "下次调用生效" : D?.applyPolicy === "reload" ? "重载后生效" : D?.applyPolicy === "immediate" ? "按插件声明立即生效" : "生效方式未提供，请核对插件";
	return /* @__PURE__ */ i("div", {
		className: `grid gap-6 ${a ? "grid-cols-1" : "grid-cols-[224px_minmax(0,1fr)]"}`,
		children: [/* @__PURE__ */ i("aside", {
			className: "space-y-4",
			children: [
				/* @__PURE__ */ i("div", {
					className: "flex flex-wrap items-center gap-2",
					children: [/* @__PURE__ */ r("h2", {
						className: "mr-auto text-sm font-semibold",
						children: "插件公开的数据"
					}), /* @__PURE__ */ r(q, {
						disabled: k,
						onClick: () => void n.refreshDataSources(),
						children: "刷新"
					})]
				}),
				t.dataSources.length ? /* @__PURE__ */ r("div", {
					className: "space-y-2",
					children: t.dataSources.map((e) => /* @__PURE__ */ i("button", {
						type: "button",
						disabled: k,
						"aria-pressed": e.id === c,
						onClick: () => A(e.id),
						className: `${e.id === c ? "bg-[var(--studio-selected)]" : "bg-[var(--surface-card)] hover:bg-[var(--surface-hover)]"} min-h-24 w-full rounded-xl p-4 text-left text-[color:var(--foreground)] disabled:opacity-50`,
						children: [/* @__PURE__ */ r("span", {
							className: "block text-sm font-medium",
							children: e.label
						}), /* @__PURE__ */ i("span", {
							className: "mt-2 block text-xs text-[color:var(--text-muted)]",
							children: [
								e.writable ? "可修改" : "只读",
								" · ",
								e.persistence === "persistent" ? "持久保存" : e.persistence === "memory" ? "内存数据" : "持久性未提供"
							]
						})]
					}, e.id))
				}) : /* @__PURE__ */ r("p", {
					className: "rounded-xl bg-[var(--muted)] p-4 text-[13px] leading-relaxed text-[color:var(--text-muted)]",
					children: "插件尚未公开数据源。空目录不代表插件没有内部状态。"
				}),
				/* @__PURE__ */ r("p", {
					className: "text-[13px] leading-relaxed text-[color:var(--text-muted)]",
					children: "只列出插件主动公开的数据。修改不会读取插件私有状态。"
				}),
				C && /* @__PURE__ */ i("div", {
					className: "space-y-3 rounded-lg bg-[var(--warning)]/10 p-3 text-[13px] text-[color:var(--warning)]",
					children: [
						/* @__PURE__ */ r("p", { children: "当前编辑尚未保存，切换会放弃这些编辑。" }),
						/* @__PURE__ */ r(q, {
							onClick: () => j(C),
							children: "放弃编辑并切换"
						}),
						/* @__PURE__ */ r(q, {
							onClick: () => w(""),
							children: "继续编辑"
						})
					]
				})
			]
		}), !D || !E ? /* @__PURE__ */ i(Z, {
			title: D ? "正在读取公开数据" : "选择一个公开数据源",
			children: ["在左侧选择数据后，可以查看业务字段、只读状态和生效方式。", t.dataNotice && /* @__PURE__ */ r("p", {
				className: "mt-3",
				children: t.dataNotice
			})]
		}) : /* @__PURE__ */ i("section", {
			className: "min-w-0 space-y-5",
			children: [
				/* @__PURE__ */ i("div", {
					className: "space-y-2",
					children: [
						/* @__PURE__ */ r("h3", {
							className: "text-lg font-semibold",
							children: D.label
						}),
						/* @__PURE__ */ i("p", {
							className: "text-sm text-[color:var(--warning)]",
							children: [g ? "有未保存修改 · " : "", F]
						}),
						!D.writable && /* @__PURE__ */ r(J, { children: "只读数据源" })
					]
				}),
				t.dataNotice && /* @__PURE__ */ r("p", {
					role: "status",
					className: "rounded-xl bg-[var(--warning)]/10 p-4 text-sm leading-relaxed text-[color:var(--warning)]",
					children: t.dataNotice
				}),
				t.dataConflict && /* @__PURE__ */ i("div", {
					role: "alert",
					className: "space-y-2 rounded-xl bg-[var(--warning)]/10 p-5 text-sm leading-relaxed text-[color:var(--warning)]",
					children: [/* @__PURE__ */ r("h4", {
						className: "font-semibold",
						children: "数据已发生变化，你的编辑已保留"
					}), /* @__PURE__ */ r("p", { children: "其他调用已经更新了这份数据。本次保存未覆盖新值，请读取最新值后比较。" })]
				}),
				/* @__PURE__ */ r("fieldset", {
					disabled: k || !D.writable,
					className: "min-w-0 space-y-5 disabled:opacity-60",
					children: Oe(D.schema) && b(m) ? Object.entries(o(o(D.schema).properties)).map(([e, t]) => /* @__PURE__ */ r("fieldset", {
						disabled: o(t).readOnly === !0,
						children: /* @__PURE__ */ r(je, {
							name: e,
							schema: u(t),
							value: m[e],
							required: s(o(D.schema).required).includes(e),
							onChange: (t) => {
								if (!b(m)) return;
								let n = { ...m };
								t === void 0 ? delete n[e] : n[e] = t, M(n);
							},
							onError: (t) => y((n) => ({
								...n,
								[e]: t
							}))
						})
					}, e)) : /* @__PURE__ */ r(Ae, {
						value: m,
						label: "公开数据JSON",
						onChange: M,
						onError: (e) => y({ json: e })
					}, `${c}:${f}`)
				}),
				O && /* @__PURE__ */ i("div", {
					className: "space-y-4 rounded-xl border border-[var(--hairline)] bg-[var(--muted)] p-4",
					children: [
						/* @__PURE__ */ r("h4", {
							className: "text-sm font-semibold",
							children: "最新值已读取，你的编辑仍保留"
						}),
						/* @__PURE__ */ r(X, {
							value: E.value,
							label: "查看刚读取的最新值"
						}),
						/* @__PURE__ */ r("p", {
							className: "text-[13px] text-[color:var(--text-muted)]",
							children: "比较后明确选择要保留的内容；这里不会自动保存。"
						}),
						/* @__PURE__ */ i("div", {
							className: "flex flex-wrap gap-3",
							children: [/* @__PURE__ */ r(q, {
								onClick: () => {
									p(E.revision);
								},
								children: "保留我的编辑，使用最新修订"
							}), /* @__PURE__ */ r(q, {
								onClick: () => {
									_(!1), h(E.value), S(JSON.stringify(E.value, null, 2)), p(E.revision);
								},
								children: "采用最新值，放弃我的编辑"
							})]
						})
					]
				}),
				/* @__PURE__ */ i("details", {
					className: "text-[13px] text-[color:var(--text-muted)]",
					children: [/* @__PURE__ */ r("summary", {
						className: "cursor-pointer",
						children: "高级 JSON 与修订信息"
					}), /* @__PURE__ */ i("div", {
						className: "mt-3 space-y-3",
						children: [
							/* @__PURE__ */ i("p", {
								className: "break-all",
								children: ["当前编辑基于修订 ", /* @__PURE__ */ r("code", { children: f })]
							}),
							!D.schemaComplete && /* @__PURE__ */ r("p", {
								className: "text-[color:var(--warning)]",
								children: "模式含被省略的敏感字段，不能用脱敏占位值恢复秘密。"
							}),
							/* @__PURE__ */ r("textarea", {
								"aria-label": "高级数据JSON",
								className: `${K} min-h-40 w-full font-mono`,
								disabled: k || !D.writable,
								value: x,
								onChange: (e) => {
									S(e.currentTarget.value), _(!0);
									try {
										h(d(e.currentTarget.value)), y({});
									} catch (e) {
										y({ json: e instanceof Error ? e.message : "JSON无效" });
									}
								}
							}),
							/* @__PURE__ */ r(X, {
								value: D.schema,
								label: "公开数据模式"
							})
						]
					})]
				}),
				P.length > 0 && /* @__PURE__ */ r("ul", {
					role: "alert",
					className: "list-inside list-disc text-[13px] text-[color:var(--destructive)]",
					children: P.map((e, t) => /* @__PURE__ */ r("li", { children: e }, t))
				}),
				/* @__PURE__ */ i("div", {
					className: "flex flex-wrap gap-3",
					children: [D.writable && !t.dataConflict && !t.error?.unconfirmed && /* @__PURE__ */ r(q, {
						primary: !0,
						disabled: k || !g || !f || !!O || P.length > 0,
						onClick: () => void N(),
						children: "保存这次修改"
					}), /* @__PURE__ */ r(q, {
						primary: t.dataConflict || t.error?.unconfirmed === !0,
						disabled: k,
						onClick: () => void n.readDataSource(c),
						children: t.error?.unconfirmed ? "读取实际状态并比较" : g || t.dataConflict ? "读取最新值并比较" : "重新读取数据"
					})]
				})
			]
		})]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/view.tsx
var Qe = {
	process: "调用记录",
	tree: "界面检查",
	data: "查看数据",
	invoke: "调用能力",
	logs: "事件与日志",
	details: "技术详情",
	report: "保存报告"
};
function $e({ controller: t, context: a }) {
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
		m(ie(t)), g({
			...G(e.innerWidth - 72, e.innerHeight - 64, t, !0),
			side: "right"
		});
		let n = () => {
			let e = w();
			m((t) => W(t, e)), g((t) => ({
				...G(t.side === "left" ? 0 : e.width, t.y, e, !0),
				side: t.side
			}));
		};
		return e.addEventListener("resize", n), () => e.removeEventListener("resize", n);
	}, []), e.useEffect(() => {
		let e = b.current?.ownerDocument;
		if (e && !o.open) return de(e, () => {
			C.current?.mode !== "ball" && g((t) => {
				let n = G(t.x, t.y, w(), !1, ue(e, t.x));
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
			...G(t.ball.x + n, t.ball.y + r, w(), !1)
		}) : t.mode === "move" ? m(W({
			...t.rect,
			x: t.rect.x + n,
			y: t.rect.y + r
		}, w())) : m(W({
			...t.rect,
			width: t.rect.width + n,
			height: t.rect.height + r
		}, w())));
	}
	function O(e) {
		let t = C.current;
		t && t.pointerId === e.pointerId && (e.currentTarget.hasPointerCapture(e.pointerId) && e.currentTarget.releasePointerCapture(e.pointerId), C.current = null, t.mode === "ball" && t.moved ? (g((e) => {
			let t = w(), n = G(e.x, e.y, t, !0), r = b.current?.ownerDocument;
			return {
				...r ? G(n.x, n.y, t, !1, ue(r, n.x)) : n,
				side: e.x + 24 < t.width / 2 ? "left" : "right"
			};
		}), S.current = !0) : t.mode === "move" && t.moved && m((e) => ae(e, w())));
	}
	let k = {
		"--df-x": `${p.x}px`,
		"--df-y": `${p.y}px`,
		"--df-width": `${p.width}px`,
		"--df-height": `${p.height}px`
	}, M = {
		"--df-x": `${h.x}px`,
		"--df-y": `${h.y}px`
	}, P = o.stale || !!o.instanceId && !o.connected, F = !!o.sessionId && !o.stale && o.connected && !o.busy, I = s === "targets" || !o.target || !o.sessionId, L = N(o.observers.map((e) => e.target), o.instanceId), R = s === "process" && !I, z = o.activity?.items.find((e) => e.commandId === o.activitySelectedId) ?? (o.activityDetail?.commandId === o.activitySelectedId ? o.activityDetail : null), B = p.width < 880;
	function te(e) {
		f(e), c("logs"), t.logs(e, !0);
	}
	function V(e) {
		c(e), e === "data" && H(), e === "logs" && f(""), e === "process" && !l && t.refreshActivity();
	}
	async function ne() {
		c("tree"), await t.action("pick", null, "", !1, !1);
	}
	function H() {
		c("data"), t.refreshDataSources();
	}
	return /* @__PURE__ */ i("div", {
		"data-deviceforge-debugger": "",
		"data-deviceforge-debugger-internal": "",
		className: "text-[color:var(--foreground)] [&_:focus-visible]:[outline:2px_solid_var(--ring)] [&_:focus-visible]:outline-offset-2",
		children: [
			/* @__PURE__ */ r("style", { children: fe }),
			/* @__PURE__ */ i("button", {
				ref: b,
				type: "button",
				"aria-label": o.open ? "收起调试器" : "打开调试器",
				"aria-expanded": o.open,
				"aria-controls": "deviceforge-debugger-panel",
				className: `${o.open ? "hidden" : "flex"} fixed left-[var(--df-x)] top-[var(--df-y)] z-[2147483001] size-12 touch-none select-none flex-col items-center justify-center rounded-full border border-[var(--studio-divider)] bg-[var(--studio-black)] text-xs font-medium text-[color:var(--studio-white)] shadow-lg hover:bg-[var(--studio-navigation)] focus-visible:ring-2 focus-visible:ring-[var(--surface-card)]`,
				style: M,
				onPointerDown: (e) => E("ball", e),
				onPointerMove: D,
				onPointerUp: O,
				onPointerCancel: O,
				onKeyDown: (e) => {
					if (!e.altKey || !e.key.startsWith("Arrow")) return;
					e.preventDefault();
					let t = e.shiftKey ? 32 : 8;
					g((n) => {
						let r = w(), i = G(n.x + (e.key === "ArrowRight" ? t : e.key === "ArrowLeft" ? -t : 0), n.y + (e.key === "ArrowDown" ? t : e.key === "ArrowUp" ? -t : 0), r, !1);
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
				children: [/* @__PURE__ */ r("span", {
					"aria-hidden": "true",
					className: "text-base text-[color:var(--studio-lime)]",
					children: "⌘"
				}), /* @__PURE__ */ r("span", { children: "调试" })]
			}),
			/* @__PURE__ */ i("section", {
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
					_ ? (e.key.startsWith("Arrow") && (e.preventDefault(), e.stopPropagation(), m((t) => oe(t, e.key, e.shiftKey, w()))), e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), m(W(_, w())), v(null), x.current?.focus()), e.key === "Enter" && (e.preventDefault(), e.stopPropagation(), v(null), x.current?.focus())) : e.key === "Escape" && (e.preventDefault(), e.stopPropagation(), o.busy?.startsWith("拾取") ? t.cancel() : T());
				},
				children: [
					/* @__PURE__ */ i("header", {
						className: "flex min-h-[60px] shrink-0 touch-none flex-wrap items-center gap-x-4 gap-y-1 bg-[var(--studio-black)] px-5 py-2 text-[color:var(--studio-white)] select-none",
						title: "拖动标题栏移动面板，靠近窗口边缘时吸附",
						onPointerDown: (e) => E("move", e),
						onPointerMove: D,
						onPointerUp: O,
						onPointerCancel: O,
						children: [
							/* @__PURE__ */ i("h1", {
								id: "deviceforge-debugger-title",
								className: "flex shrink-0 items-center gap-3 text-[17px] font-semibold",
								children: [/* @__PURE__ */ r("span", {
									"aria-hidden": "true",
									className: "flex size-8 items-center justify-center rounded-lg bg-[var(--studio-divider)]",
									children: "⌘"
								}), "插件调试器"]
							}),
							/* @__PURE__ */ i("span", {
								className: "mr-auto flex items-center gap-2 text-xs",
								children: [/* @__PURE__ */ r("span", { className: `${!P && o.connected ? "bg-[var(--studio-lime)]" : "bg-[var(--studio-muted)]"} size-2 rounded-full` }), P ? "已断开" : o.connected ? "已连接" : "待连接"]
							}),
							!I && o.target && /* @__PURE__ */ i("label", {
								className: `${B ? "order-last w-full" : "max-w-[42%]"} flex min-w-0 items-center gap-2 text-xs text-[color:var(--studio-muted)]`,
								children: [/* @__PURE__ */ r("span", {
									className: "shrink-0",
									children: "操作插件"
								}), L.length < 2 ? /* @__PURE__ */ r("strong", {
									className: "truncate text-sm text-[color:var(--studio-white)]",
									children: j(o.target)
								}) : /* @__PURE__ */ r("select", {
									"aria-label": "操作插件",
									className: "h-9 min-w-0 flex-1 truncate rounded-md bg-[var(--studio-divider)] px-3 text-[13px] text-[color:var(--studio-white)]",
									value: A(o.target),
									disabled: !!o.busy,
									onChange: (e) => void t.activatePlugin(e.currentTarget.value),
									children: L.map((e) => /* @__PURE__ */ r("option", {
										value: e.key,
										children: e.name
									}, e.key))
								})]
							}),
							o.sessionId && I ? /* @__PURE__ */ r("button", {
								type: "button",
								className: "text-[13px]",
								onClick: () => {
									t.clearRequested(), c("process");
								},
								children: "返回记录"
							}) : !I && /* @__PURE__ */ i("button", {
								type: "button",
								className: "text-[13px]",
								onClick: () => c("targets"),
								children: [
									"更换插件 (",
									L.length,
									")"
								]
							}),
							/* @__PURE__ */ r("button", {
								type: "button",
								"aria-label": "收起调试器，保留会话",
								className: "text-[13px]",
								onClick: T,
								children: "收起"
							}),
							/* @__PURE__ */ r("button", {
								type: "button",
								"aria-label": "关闭调试会话，保留悬浮入口",
								className: "size-8 rounded-md text-xl hover:bg-[var(--studio-divider)]",
								onClick: () => {
									t.close().then(() => b.current?.focus());
								},
								children: "×"
							})
						]
					}),
					!I && /* @__PURE__ */ r("nav", {
						"aria-label": "调试工具",
						className: `${B ? "flex-wrap gap-x-3 px-3" : "gap-6 px-5"} flex min-h-12 shrink-0 items-stretch border-b-2 border-[var(--studio-black)] py-1.5`,
						children: Object.keys(Qe).map((e) => /* @__PURE__ */ r(ee, {
							"aria-pressed": e === s,
							className: e === "report" ? "ml-auto" : "",
							onClick: () => V(e),
							children: Qe[e]
						}, e))
					}),
					/* @__PURE__ */ i("div", {
						className: `${R || I ? "flex flex-col overflow-hidden" : "overflow-auto p-6"} min-h-0 flex-1`,
						children: [
							o.error && /* @__PURE__ */ i("div", {
								role: "alert",
								className: `${R || I ? "mx-4 my-2 max-h-28 shrink-0 overflow-auto" : "mb-3"} space-y-2 rounded-md bg-[var(--destructive)]/5 p-3 text-[13px] text-[color:var(--destructive)]`,
								children: [
									/* @__PURE__ */ r("p", { children: o.error.message }),
									/* @__PURE__ */ r("code", {
										className: "block break-all text-xs",
										children: o.error.code
									}),
									/* @__PURE__ */ r(ge, { value: o.error.logId })
								]
							}),
							P && /* @__PURE__ */ i("div", {
								className: `${R ? "shrink-0 border-b border-[var(--hairline)] bg-[var(--warning)]/10 px-6 py-3" : "mb-4"} flex flex-wrap items-center gap-3 text-[13px] text-[color:var(--warning)]`,
								children: [/* @__PURE__ */ i("span", {
									className: "mr-auto",
									children: [o.target ? "最后观测已过期；" : "调试连接已断开；", "重新连接只恢复观察，不重放先前动作。"]
								}), /* @__PURE__ */ r(q, {
									disabled: !!o.busy,
									onClick: () => void t.reconnect(!0),
									children: o.target ? "重新连接并核对目标" : "重新连接调试器"
								})]
							}),
							I ? /* @__PURE__ */ r(Ce, {
								state: o,
								controller: t,
								narrow: B
							}) : /* @__PURE__ */ i(n, { children: [
								s === "process" && /* @__PURE__ */ r(Ye, {
									state: o,
									controller: t,
									narrow: B,
									onLogs: te,
									onData: H,
									onInspect: () => void ne(),
									onDetails: () => c("details"),
									onTargets: () => c("targets")
								}, o.observers[0]?.sessionId),
								s === "logs" && /* @__PURE__ */ r(ve, {
									state: o,
									controller: t,
									initialQuery: d
								}),
								s === "tree" && /* @__PURE__ */ i(n, { children: [
									/* @__PURE__ */ i("div", {
										className: "mb-4 flex flex-wrap items-center gap-3",
										children: [/* @__PURE__ */ r(q, {
											primary: !0,
											disabled: !F || o.target?.kind !== "browser",
											onClick: () => void ne(),
											children: "在页面上选择"
										}), o.target?.kind === "server" && /* @__PURE__ */ r("span", {
											className: "text-sm",
											children: "该插件没有可检查的页面。"
										})]
									}),
									/* @__PURE__ */ r(_e, { value: o.result }),
									/* @__PURE__ */ i("details", {
										open: !0,
										className: "mt-4 rounded-xl border border-[var(--hairline)] p-4",
										children: [/* @__PURE__ */ r("summary", {
											className: "cursor-pointer text-sm font-medium",
											children: "节点树、属性与界面检查工具"
										}), /* @__PURE__ */ r("div", {
											className: "mt-4",
											children: /* @__PURE__ */ r(Se, {
												state: o,
												controller: t
											})
										})]
									})
								] }),
								s === "data" && /* @__PURE__ */ r(Ze, {
									state: o,
									controller: t,
									narrow: p.width < 1040
								}),
								s === "invoke" && /* @__PURE__ */ i(n, { children: [/* @__PURE__ */ r(Me, {
									state: o,
									controller: t
								}, o.sessionId), /* @__PURE__ */ r("div", {
									className: "mt-4",
									children: /* @__PURE__ */ r(_e, { value: o.result })
								})] }),
								s === "details" && /* @__PURE__ */ r(Xe, {
									state: o,
									controller: t,
									context: a,
									onInvoke: () => c("invoke"),
									onResize: () => {
										v(p), x.current?.focus();
									}
								}),
								s === "report" && /* @__PURE__ */ r(Be, {
									state: o,
									controller: t,
									context: a
								}, o.sessionId)
							] })
						]
					}),
					/* @__PURE__ */ i("footer", {
						className: "relative flex min-h-9 shrink-0 items-center gap-3 border-t border-[var(--hairline)] bg-[var(--surface-chrome)] pl-5 pr-10 text-xs text-[color:var(--text-muted)]",
						children: [
							/* @__PURE__ */ r("span", {
								className: "mr-auto min-w-0 truncate",
								title: o.notice,
								children: o.busy || (I ? "选择插件" : R ? `正在观察 ${L.length} 个插件 · ${l ? "自动刷新已暂停" : o.activityFollowing ? "跟随最新" : z ? "已固定第 " + z.sequence + " 条" : "已停止跟随"}` : s === "report" ? `仅导出操作插件 · ${o.target && j(o.target)}` : o.notice)
							}),
							R && /* @__PURE__ */ r("button", {
								type: "button",
								className: "shrink-0 text-[color:var(--foreground)]",
								onClick: () => {
									l && t.refreshActivity(), u(!l);
								},
								children: l ? "继续刷新" : "暂停刷新"
							}),
							o.busy && /* @__PURE__ */ r(q, {
								onClick: () => t.cancel(),
								children: "停止等待"
							}),
							/* @__PURE__ */ r("span", {
								role: "status",
								className: "sr-only",
								children: _ ? "方向键每次8像素，Shift32像素；Enter应用，Esc取消" : o.notice
							}),
							_ && /* @__PURE__ */ r("button", {
								ref: x,
								type: "button",
								className: "text-[13px] font-medium text-[color:var(--studio-action-ink)]",
								onClick: () => v(null),
								children: "完成尺寸调整"
							}),
							/* @__PURE__ */ r("button", {
								type: "button",
								"aria-label": "拖动调整调试面板尺寸",
								className: "absolute right-0 bottom-0 flex size-7 touch-none cursor-se-resize items-center justify-center rounded-br-xl text-lg text-[color:var(--text-muted)] focus-visible:-outline-offset-2!",
								onPointerDown: (e) => E("resize", e),
								onPointerMove: D,
								onPointerUp: O,
								onPointerCancel: O,
								onKeyDown: (e) => {
									e.key.startsWith("Arrow") && (e.preventDefault(), m((t) => oe(t, e.key, e.shiftKey, w())));
								},
								children: "╱╱"
							})
						]
					})
				]
			}),
			o.open && o.busy?.startsWith("拾取") && /* @__PURE__ */ i("div", {
				role: "status",
				className: "fixed bottom-6 left-1/2 z-[2147483001] -translate-x-1/2 rounded-full border border-[var(--hairline)] bg-[var(--surface-raised)] px-5 py-3 text-sm shadow-lg",
				children: ["在页面上选择元素 · Esc 取消 ", /* @__PURE__ */ r(q, {
					onClick: () => t.cancel(),
					children: "取消选择"
				})]
			})
		]
	});
}
//#endregion
//#region ../examples/browser-debugger/src/controller-data.ts
function et(e, t) {
	let n = D(e, t);
	if (!n || n.sourceId !== t) throw Error("插件数据回执缺少有效的源标识、修订或业务值，或来自其他数据源");
	return n;
}
function tt(e) {
	return {
		refreshDataSources: () => e.run("读取数据源目录", async (t) => {
			let n = await e.tool("data_catalog", {}, t);
			e.patch({
				dataSources: E(n),
				dataNotice: c(o(n).coverage, "已读取插件主动登记的数据源；空目录不代表插件没有内部状态。")
			});
		}),
		readDataSource: (t, n = null) => e.run("读取插件数据", async (r) => {
			if (!e.snapshot().dataSources.some((e) => e.id === t)) throw Error("请先刷新并选择当前目标已登记的数据源");
			let i = et(await e.tool("data_read", {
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
				let o = et(await e.tool("data_write", {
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
				let n = p(t);
				throw /^(debugger_)?(revision_conflict|data_conflict)$/.test(n.code) ? e.patch({
					dataConflict: !0,
					dataNotice: "数据已发生变化；你的编辑已保留，请读取最新值并比较后再保存。"
				}) : e.patch({ dataNotice: n.unconfirmed ? "保存结果未确认，请读取实际状态；不会自动重放写入。" : n.message }), t;
			}
		})
	};
}
//#endregion
//#region ../examples/browser-debugger/src/activity-history.ts
var nt = 500;
function rt(e, t, n, r, i) {
	let a = /* @__PURE__ */ new Map();
	for (let t of e?.items ?? []) a.set(t.commandId, t);
	for (let e of t.items) a.set(e.commandId, e);
	n && !a.has(n.commandId) && a.set(n.commandId, n);
	let o = [...a.values()].sort((e, t) => t.sequence - e.sequence), s = o.slice(0, nt), c = r ? a.get(r) : void 0;
	c && !s.some((e) => e.commandId === c.commandId) && (s.pop(), s.push(c), s.sort((e, t) => t.sequence - e.sequence));
	let l = e?.items[0]?.sequence, u = t.items.some((t) => e?.items.some((e) => e.commandId === t.commandId)), d = l !== void 0 && (u || t.nextBefore === null || t.nextBefore <= l), f = !i && d && e ? e.nextBefore : t.nextBefore;
	return {
		...t,
		items: s,
		nextBefore: f,
		gap: t.gap || e?.gap === !0 || o.length > s.length
	};
}
function it(e) {
	return Math.max(0, ...e.filter((e) => e.tool !== "inspect").map((e) => e.sequence));
}
function at(e, t) {
	return e.filter((e) => e.tool !== "inspect" && e.sequence > t).length;
}
function ot(e, t, n, r) {
	let i = [], a = t.map(({ observer: t, page: n }) => {
		if (!n) return t;
		let a = h(t.target), { nextBefore: o } = rt(e && {
			...e,
			nextBefore: t.nextBefore,
			items: e.items.filter((e) => e.source && h(e.source) === a)
		}, n, null, null, r);
		return i.push(...n.items.map((e) => ({
			...e,
			source: t.target
		}))), {
			...t,
			nextBefore: o,
			issue: n.unavailable ?? void 0
		};
	}), o = Math.max(0, ...a.map((e) => e.nextBefore ?? 0)), s = rt(e, {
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
//#region ../examples/browser-debugger/src/controller.ts
function st(e) {
	let t = k(e), n = new AbortController(), r = /* @__PURE__ */ new Set(), i = /* @__PURE__ */ new Set(), a = /* @__PURE__ */ new Map(), d = new AbortController(), f = 0, b = !1, x = 0, S = null, w = 0, T = {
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
		if (!b) {
			T = {
				...T,
				...e
			};
			for (let e of r) e();
		}
	}
	function j(e, t, n, r, i) {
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
	function N() {
		return d.abort(), d = new AbortController(), f++, f;
	}
	let P = () => Math.min(12e4, Math.max(45e3, l(o(T.capabilities).reload_timeout_ms, 5e4)));
	async function F(t, r, i = !1, a = 15e3) {
		if (b || e.signal.aborted) return;
		if (T.busy && !i) {
			D({ notice: `正在${T.busy}，可取消当前等待后再操作。` });
			return;
		}
		i && N();
		let o = f, s = AbortSignal.any([
			d.signal,
			n.signal,
			e.signal,
			AbortSignal.timeout(a)
		]);
		D({
			busy: t,
			error: null
		});
		try {
			await m(r(s), s);
		} catch (e) {
			if (o !== f || b) return;
			let n = p(e);
			j(t, {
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
			!b && o === f && D({ busy: null });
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
			let t = p(e);
			if (!i.aborted && r.command_id === void 0 && /(?:capability_unavailable|tool_(?:not_found|unavailable)|unknown_tool|service_unavailable)$/.test(t.code)) return {
				target: g(n),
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
		let n = T.activity?.items.find((t) => t.commandId === e)?.source, r = n ? T.observers.find((e) => h(e.target) === h(n)) : T.observers.length === 1 ? T.observers[0] : null;
		if (!r) throw Error("无法确认此记录所属的插件，请刷新记录");
		let i = C(await L(r, { command_id: e }, t), r.target);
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
					page: C(await L(r, {
						limit: 20,
						...n && i != null ? { before: i } : {}
					}, t), r.target)
				};
			} catch (e) {
				if (t.aborted || T.observers.length === 1) throw e;
				return {
					observer: {
						...r,
						issue: p(e).message
					},
					page: null
				};
			}
		}));
		t.throwIfAborted();
		let { activity: i, observers: a, latest: o } = ot(T.activity, r, S, n), s = S ?? o?.commandId;
		if (D({
			activity: i,
			observers: a,
			activityNewCount: S ? at(i.items, w) : 0,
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
		let n = o(e), r = y(n.tree);
		if (!r) {
			let e = s(n.roots).map((e) => ({
				id: c(o(e).root_id),
				label: c(o(e).contribution_id)
			})).filter((e) => e.id);
			D({
				notice: c(n.reason, "当前目标未提供可读取的 UI 树"),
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
			rootId: c(n.root_id, T.rootId),
			stale: !1,
			queries: null,
			selectedNodeId: a.nodes.some((e) => e.id === T.selectedNodeId) ? T.selectedNodeId : "",
			notice: "已读取观测结构；可观测不等于可插入，DOM 存在不证明像素可见或业务成功。"
		});
	}
	function ee(e) {
		let t = T.tree;
		if (!t) return;
		let n = y({
			id: t.id,
			observedAt: t.observedAt,
			nodes: s(o(e).nodes)
		});
		n && D({ tree: {
			...t,
			nodes: [...new Map([...t.nodes, ...n.nodes].map((e) => [e.id, e])).values()]
		} });
	}
	async function te(e, t) {
		let n = T.target;
		if (!n) throw Error("请先选择插件");
		let r = T.observers.filter((e) => A(e.target) === A(n)), i = await I("inspect", {}, e), a = [];
		for (let t of r) try {
			let n = t.sessionId === T.sessionId ? i : await I("inspect", {}, e, t.sessionId);
			for (let e of O(n)) a.push({
				...e,
				ownerSession: t.sessionId,
				...r.length > 1 && {
					ownerKind: t.target.kind,
					key: JSON.stringify([t.sessionId, e.key])
				}
			});
		} catch (n) {
			e.throwIfAborted(), j("读取公开目录失败", u(p(n).message), "error", p(n).logId, t);
		}
		let l = s(o(i).roots).map((e) => ({
			id: c(o(e).root_id),
			label: c(o(e).contribution_id)
		})).filter((e) => e.id);
		D({
			inspection: i,
			entries: a,
			roots: l,
			rootId: l.some((e) => e.id === T.rootId) ? T.rootId : l.length === 1 ? l[0]?.id ?? "" : "",
			notice: l.length > 1 ? "此目标有多个挂载根，请明确选择一个后读取 UI 树。" : "已检查公开目录与代次。"
		}), t && T.target?.kind === "browser" && l.length === 1 && B(await I("ui_tree", { root_id: l[0]?.id ?? "" }, e));
	}
	async function V(n) {
		let r = await t.call("targets", {}, n), i = {};
		if (e.services) try {
			i = o((await e.services.call({
				id: "host.browser-plugins",
				version: "1"
			}, { action: "snapshot" }, n)).data);
		} catch {
			n.throwIfAborted();
		}
		let a = o(i.installations), c = a.known === !0 ? s(a.entries) : [];
		if (o(T.capabilities).installation_directory === !0 && (a.known !== !0 || T.busy === "刷新目标目录" || T.requested?.installationId)) try {
			c = s(o((await t.service("installation", {}, n)).data).installations);
		} catch {
			n.throwIfAborted();
		}
		n.throwIfAborted();
		let l = T.requested;
		l?.installationId && !c.some((e) => o(e).id === l.installationId) && (c = [...c, {
			id: l.installationId,
			components: l.candidates.map((e) => ({
				id: e.pluginId,
				kind: e.kind
			}))
		}]), D({
			targets: M(v(r.data), c, s(i.bundled)),
			logId: r.logId ?? T.logId
		});
	}
	async function ne(e, n) {
		await t.call("session", {
			action: "close",
			session_id: e
		}, n), n.throwIfAborted(), i.delete(e);
		let r = a.get(e);
		a.delete(e), await r?.();
	}
	function H(e) {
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
		let s = o((await t.call("session", {
			action: "open",
			target: g(n)
		}, r)).data), l = c(s.session_id);
		if (l && i.add(l), l && e.debug?.registerSession && a.set(l, e.debug.registerSession(l)), r.throwIfAborted(), !l || s.state !== "active") throw Error("宿主没有返回有效活动会话");
		let u = _(s.target);
		if (!u || h(u) !== h(n)) throw Error("会话身份与明确选定目标不一致");
		return {
			target: n,
			sessionId: l,
			nextBefore: null
		};
	}
	async function U(e) {
		let t = await Promise.allSettled([...i].map((t) => ne(t, e)));
		e.throwIfAborted();
		let n = t.find((e) => e.status === "rejected");
		if (n) throw n.reason;
	}
	async function W(e) {
		let t = [...new Map(e.map((e) => [h(e), e])).values()], n = t[0];
		n && await F("切换目标", async (e) => {
			S = null, w = 0, H(n), D({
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
			}), await U(e);
			let r = [];
			try {
				for (let n of t) r.push(await re(n, e));
				e.throwIfAborted();
			} catch (t) {
				throw e.aborted || await U(e), t;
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
				D({ error: p(t) });
			}
			await z(void 0, e);
		}, !0);
	}
	function ie(e) {
		return F("切换操作插件", async (n) => {
			let r = T.observers.filter((t) => A(t.target) === e), i = r.find((e) => e.target.kind === "browser") ?? r[0];
			if (!i) throw Error("请重新选择插件");
			let a = i.sessionId, s = await t.call("session", {
				action: "get",
				session_id: a
			}, n);
			n.throwIfAborted();
			let c = o(s.data), l = _(c.target);
			if (c.state !== "active" || !l || h(l) !== h(i.target)) throw Error("该插件的会话已过期，请重新选择插件");
			H(i.target), D({
				sessionId: a,
				sessionState: "active",
				connected: !0
			}), await te(n, !1);
		});
	}
	async function ae() {
		b || T.busy || !T.open || await F("核对连接", async (e) => {
			let n = await t.service("status", {}, e);
			e.throwIfAborted();
			let r = o(o(n.data).bridge), i = c(r.instanceId) || c(r.instance_id), a = r.state === "connected";
			if (D({ capabilities: n.data }), (!T.target || T.target.kind === "browser" && T.target.instanceId === T.instanceId) && (!a || i !== T.instanceId)) D({
				connected: !1,
				stale: !0,
				sessionState: "disconnected",
				notice: c(r.reason, "连接已断开或实例已更换；保留最后快照，只读查看，不自动重放。")
			});
			else if (T.sessionId) {
				let n = await t.call("session", {
					action: "get",
					session_id: T.sessionId
				}, e);
				e.throwIfAborted();
				let r = o(n.data), i = _(r.target);
				(r.state !== "active" || !i || !T.target || h(i) !== h(T.target)) && D({
					stale: !0,
					connected: !1,
					sessionState: c(r.state, "target_changed"),
					notice: "会话或目标代次已改变，最后快照已过期；请明确重新选择当前目标。"
				});
			}
		});
	}
	async function oe(e, t) {
		if (T.target?.kind === "server" && T.sessionId) return V(e);
		D({
			connected: !1,
			stale: !0,
			sessionState: "disconnected",
			notice: t + "。可选择服务器插件，浏览器插件请在更新宿主后重新连接。"
		}), await V(e);
	}
	async function G() {
		D({ open: !0 }), await F("连接调试桥", async (e) => {
			let n = await t.service("capabilities", {}, e);
			e.throwIfAborted(), D({ capabilities: n.data });
			let r = o(o(n.data).bridge);
			if (r.state === "disconnected") return D({
				instanceId: c(r.instanceId) || c(r.instance_id) || T.instanceId,
				logId: n.logId ?? T.logId
			}), oe(e, c(r.reason, "浏览器调试桥已断开"));
			let i;
			try {
				i = await t.service("start", {}, e);
			} catch (t) {
				return e.throwIfAborted(), oe(e, p(t).message);
			}
			e.throwIfAborted();
			let a = c(o(i.data).instance_id);
			if (!a) throw Error("调试桥未返回当前实例标识");
			D({
				instanceId: a,
				connected: !0,
				notice: "已连接当前浏览器实例，请选择要调试的插件。"
			}), await V(e);
		});
	}
	function se() {
		if (b) return;
		b = !0, d.abort(), n.abort(), r.clear(), e.signal.removeEventListener("abort", se);
		let o = AbortSignal.timeout(2e3), s = [...i].map((e) => {
			let n = a.get(e);
			return n ? Promise.resolve(n()) : t.call("session", {
				action: "close",
				session_id: e
			}, o);
		});
		return i.clear(), a.clear(), m(Promise.allSettled(s), o).then(() => void 0, () => void 0);
	}
	return e.signal.addEventListener("abort", se, { once: !0 }), e.signal.aborted && se(), {
		snapshot: E,
		subscribe(e) {
			return r.add(e), () => {
				r.delete(e);
			};
		},
		open: G,
		collapse() {
			D({ open: !1 });
		},
		cancel() {
			N(), D({
				busy: null,
				activityDetailState: T.activityDetail ? "ready" : T.activitySelectedId ? "failed" : "idle",
				notice: "已取消当前等待；已派发副作用结果未确认，不会自动重放。"
			});
		},
		select: (e) => W([e]),
		selectMany: W,
		activatePlugin: ie,
		checkConnection: ae,
		refreshTargets: () => F("刷新目标目录", V),
		refreshActivity: (e) => T.busy ? Promise.resolve() : F("读取调试调用", (t) => z(e, t)),
		selectActivity: (e) => F("读取调试调用结果", async (t) => {
			if (!e.trim()) throw Error("请选择要查看的调试调用");
			let n = T.activityFollowing, r = it(T.activity?.items ?? []);
			D({
				activitySelectedId: e,
				activityFollowing: !1,
				activityNewCount: 0,
				activityDetailState: "loading",
				activityDetail: T.activityDetail?.commandId === e ? T.activityDetail : null
			});
			try {
				let n = await R(e, t);
				t.throwIfAborted(), S = e, w = r;
				let i = T.activity;
				D({
					activityDetail: n,
					activityDetailState: "ready",
					...i ? { activity: rt(i, {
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
			S = null, w = 0, D({
				activityFollowing: !0,
				activityNewCount: 0
			}), await z(void 0, e);
		}, T.busy === "读取调试调用" || T.busy === "读取调试调用结果"),
		...tt({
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
			}), T.instanceId ? await F("带入市场目标", V, !0) : await G(), D({ notice: "已显示市场选中的插件，请确认后开始调试。" }));
		},
		clearRequested() {
			D({ requested: null });
		},
		reconnect: (e) => F("显式重新连接", async (n) => {
			if (!e) throw Error("重连将创建新浏览器实例，请先明确确认");
			let r = await t.service("reconnect", { input: { confirmed: e } }, n);
			n.throwIfAborted();
			let i = c(o(r.data).instance_id);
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
				notice: o(a.data).limited === !0 ? "日志搜索已受限截断；结果不是完整日志。" : "已读取服务器公共日志。"
			});
		}),
		refreshInspection: () => F("检查目标", (e) => te(e, !1)),
		async close() {
			await F("关闭调试会话", async (e) => {
				await U(e), D({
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
			T.roots.some((t) => t.id === e) && (N(), D({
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
			let t = T.tree, n = o(o(t?.raw).page);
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
				queries: s(o(n).nodes).map((e) => c(o(e).id)),
				result: n,
				notice: c(o(n).reason, "语义查询已完成；不完整观测不能证明节点不存在。")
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
				notice: c(o(r).reason, "已请求导航，未证明页面或业务完成。")
			});
		}),
		assertion: (e) => F("执行结构断言", async (t) => {
			let n = await I("ui_assert", {
				root_id: T.rootId,
				assertion: e
			}, t);
			D({
				result: n,
				notice: `断言 ${c(o(n).status, "结果未知")}：${c(o(n).reason)}`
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
				notice: c(o(r).reason, "已比较选定挂载根的两个快照。")
			});
		}),
		action: (e, t, n, r, i) => F(e === "pick" ? "拾取节点（Esc 取消）" : "执行节点动作", async (a) => {
			if (e !== "pick" && !t) throw Error("请先选择当前快照中的节点");
			if (e !== "highlight" && e !== "pick" && (!r || !i)) throw Error("请分别确认本次动作和未知副作用；可能间接影响设备");
			let s = e === "pick" ? { type: e } : {
				type: e,
				confirmed: r,
				allowUnknownSideEffects: i
			};
			t && e !== "pick" && (s.target = {
				id: t.id,
				generation: t.generation,
				revision: t.revision
			}), e === "fill" && (s.value = n), e === "select" && (s.values = n.split("\n").filter(Boolean));
			let l = await I("ui_action", {
				...T.rootId && e !== "pick" ? { root_id: T.rootId } : {},
				action: s
			}, a);
			if (D({
				result: l,
				notice: c(o(l).reason, "已收到节点动作回执；业务结果仍需核对。")
			}), j(`节点动作 ${e}`, l, "info", T.logId), e === "pick") {
				let e = o(l), t = o(e.owner), n = o(e.target);
				if (e.status === "picked" && t.pluginId === T.target?.pluginId && String(t.generation) === T.target?.generation) {
					let t = c(e.root_id);
					t && D({ rootId: t }), B(await I("ui_tree", t ? { root_id: t } : {}, a)), !T.tree?.nodes.some((e) => e.id === n.id) && c(n.id) && ee(await I("ui_query", {
						root_id: T.rootId,
						query: {
							id: c(n.id),
							limit: 1
						}
					}, a)), T.tree?.nodes.some((e) => e.id === n.id) && D({ selectedNodeId: c(n.id) });
				} else e.source === "host-dom" ? D({
					selectedNodeId: "",
					notice: "已拾取宿主普通节点，仅展示只读身份；普通节点不能作为插件动作目标或插入槽位。"
				}) : e.status === "picked" && D({ notice: "拾取到其他插件，仅展示归属；请明确切换目标后再查看。" });
			}
		}),
		invoke: (e, t, n, r, i = !1) => F("试调用公开入口", async (a) => {
			let o = T.observers.find((t) => t.sessionId === e.ownerSession);
			if (!T.entries.includes(e) || !e.available || !o || !T.target || A(o.target) !== A(T.target)) throw Error("调用入口不在当前目标目录中");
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
			}), j(`试调用 ${e.id}`, c, "info", T.logId, o);
		}),
		reload: (e) => F("重载选定插件", async (t) => {
			let n = T.target;
			if (!n || !e) throw Error("请明确确认当前插件 ID 和代次后重载");
			let r = await I("reload", { confirmed: !0 }, t);
			D({ result: r }), j("插件重载", r, "info", T.logId), await V(t);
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
				let { target: r, sessionId: i, eventCursor: a = 0 } = n, d = await t.call("events", {
					session_id: i,
					after: a,
					limit: 100
				}, e), f = o(d.data), p = s(f.events).map((e) => {
					let t = o(e), n = c(t.command_state) || c(t.session_state);
					return {
						key: `${i}:${l(t.sequence)}`,
						sequence: l(t.sequence),
						target: r,
						sessionId: i,
						level: /failed|unconfirmed|disconnected/.test(n) ? "error" : "info",
						label: `${c(t.kind)} ${n}`.trim(),
						logId: c(t.log_id) || d.logId,
						raw: u(e)
					};
				});
				return {
					observer: {
						...n,
						eventCursor: l(f.next_after, a)
					},
					rows: p,
					page: f,
					logId: d.logId
				};
			}));
			e.throwIfAborted();
			let r = n.flatMap((e) => e.rows).sort((e, t) => e.sequence - t.sequence), i = [...new Map([...T.events, ...r].map((e) => [e.key, e])).values()].slice(-500), a = n.some((e) => e.page.gap === !0), d = n.find((e) => e.observer.sessionId === T.sessionId);
			D({
				events: i,
				observers: n.map((e) => e.observer),
				cursor: d?.observer.eventCursor ?? 0,
				eventGap: a,
				droppedEvents: n.reduce((e, t) => e + l(t.page.dropped_events), 0),
				logId: d?.logId ?? null,
				notice: a ? "事件游标存在缺口；请保留截断提示，不据此推断没有发生事件。" : "事件分页已更新。"
			});
		}),
		report: (e = !1, t = "json") => F("汇总调试报告", async (n) => {
			let r = await I("report", { export: e ? t : "none" }, n);
			D({
				report: r,
				notice: o(r).artifact ? "宿主已返回报告产物；可通过公开产物入口下载。" : "已汇总内存证据，可下载本地 JSON / Markdown；不是完整生产验收。"
			});
		}),
		reportNext: () => F("读取报告快照续页", async (e) => {
			let t = o(T.report), n = ze(T.report);
			if (!n) throw Error("报告没有可读取的快照续页");
			let r = o(await I("ui_tree", {
				root_id: n.rootId,
				snapshot_id: n.snapshotId,
				offset: n.offset,
				limit: 500
			}, e));
			if (!y(r.tree)) throw Error("报告快照续页未返回有效结构树");
			D({
				report: u({
					...t,
					ui_snapshot_pages: [...s(t.ui_snapshot_pages), r]
				}),
				notice: "已读取指定快照续页；报告仍保留分页与不完整观测说明。"
			});
		}),
		dispose: se
	};
}
//#endregion
//#region ../examples/browser-debugger/src/index.tsx
var ct = {
	id: "deviceforge_debugger",
	version: "0.1.1",
	apiVersion: 2,
	panels: [],
	contributions: { components: [{
		id: "deviceforge_debugger.floating",
		title: "DeviceForge 调试器",
		slot: "developer.tools",
		mode: "append",
		async mount(e, n) {
			let i = e.ownerDocument.location?.hostname;
			if (!i || !([
				"localhost",
				"[::1]",
				"[::ffff:7f00:1]"
			].includes(i) || /^127(?:\.\d{1,3}){3}$/.test(i))) return () => {};
			let a = e.ownerDocument.createElement("div");
			a.setAttribute("data-deviceforge-debugger", ""), a.setAttribute("data-deviceforge-debugger-internal", ""), e.append(a);
			let l = st(n), u = t(a);
			u.render(/* @__PURE__ */ r($e, {
				controller: l,
				context: n
			}));
			let d = n.extensions?.subscribeEvent("host.debugger.target_requested", (e) => {
				let t = o(e.data), n = (Array.isArray(t.candidates) ? s(t.candidates) : [t]).map((e) => ({
					kind: c(o(e).target_kind),
					pluginId: c(o(e).plugin_id)
				})).filter((e) => (e.kind === "browser" || e.kind === "server") && e.pluginId);
				l.requestTargets(n, c(t.installation_id) || null);
			}), f = !1, p = n.onDispose(async () => {
				f || (f = !0, d?.(), u.unmount(), a.remove(), await l.dispose());
			});
			return async () => {
				await p();
			};
		}
	}] }
};
//#endregion
export { ct as default };

//# sourceMappingURL=index.js.map