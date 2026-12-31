#!/usr/bin/env bun
/**
 * The app's conventions, checked instead of written down. Run from the repo root:
 *
 *   bun scripts/check-conventions.ts            # check MemosNSH/
 *   bun scripts/check-conventions.ts --self-test # prove each rule fails on a bad fixture
 *
 * Each rule returns its violations as `file:line: message`. CI runs both modes.
 */

import { readFileSync, existsSync, statSync } from "node:fs";
import { join, relative, dirname, resolve } from "node:path";

type Files = Map<string, string>; // repo-relative path → contents
type Rule = { id: string; why: string; check: (files: Files) => string[] };

const APP = "MemosNSH";

// ── helpers ────────────────────────────────────────────────────────────────────────────────────────────────────────

const lineOf = (src: string, index: number) => src.slice(0, index).split("\n").length;
const isTest = (f: string) => /\.test\.tsx?$/.test(f) || f.includes("/tests/");
const isSource = (f: string) => f.startsWith(`${APP}/`) && /\.tsx?$/.test(f) && !f.endsWith(".d.ts");
/** Feature code: what DESIGN.md calls "features" (everything that draws a screen but isn't the ui layer). */
const isFeature = (f: string) =>
  isSource(f) && !isTest(f) && /^MemosNSH\/(components|shell|pages)\/|^MemosNSH\/(App\.tsx|nav\.ts)$/.test(f);

/** Blanks out comments, keeping offsets (so line numbers stay right). Strings are left as they are. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|(?<![:"'`\\])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, " "));
}

/** String and template literals, with where they start. */
function* literals(src: string): Generator<{ text: string; index: number }> {
  const code = stripComments(src);
  for (const m of code.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g)) {
    yield { text: m[0].slice(1, -1), index: m.index! };
  }
}

function readJson(files: Files, path: string): any {
  const src = files.get(path);
  if (src === undefined) throw new Error(`${path} is missing`);
  return JSON.parse(src);
}

/** Relative luminance of a `#rrggbb` color. */
function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex);
  if (!m) return NaN;
  const [r, g, b] = m.slice(1).map((h) => {
    const c = parseInt(h, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// ── rules ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** NSH components a feature may draw directly: the layout primitives, and what `ui/` deliberately doesn't wrap. */
const NSH_TAGS_FEATURES_MAY_DRAW = new Set([
  "View", "Text", "Scroll", "List", "Image", "AnimatedNode",
  "Window", // the app's one window, in App.tsx
  "NavStack", "NavPage", // the phone's navigation stack is the shell itself
  "TextView", // Markdown rendering, configured once in components/MemoContent.tsx
]);

/** Tailwind's own `ease-*` classes; anything else must be a curve in nsh.json's `tailwind.ease`. */
const TAILWIND_EASES = new Set(["linear", "in", "out", "in-out"]);

/** Characters that are icons drawn as text. Use `ui/Icon` (Lucide) instead. */
const GLYPH_ICONS = /[✕✖✓✔✗✘›‹⋯⌄▾▸▴◂⨯]/u;

const rules: Rule[] = [
  {
    id: "ui-layer",
    why: "Features draw with ui/ and the layout primitives, so every control looks and moves the same.",
    check(files) {
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!isFeature(f)) continue;
        const code = stripComments(src);
        if (/from\s+"nsh-ui"/.test(code)) out.push(`${f}:${lineOf(src, code.search(/from\s+"nsh-ui"/))}: imports "nsh-ui"; take the component from ui/ (add it there if it is missing)`);
        for (const m of code.matchAll(/import\s+\{([^}]*)\}\s+from\s+"(nsh(?:\/[a-z]+)?)"/g)) {
          for (const raw of m[1].split(",")) {
            const part = raw.trim();
            if (!part || part.startsWith("type ")) continue;
            const local = part.split(/\s+as\s+/).pop()!.trim();
            if (!/^[A-Z]/.test(local) || NSH_TAGS_FEATURES_MAY_DRAW.has(local)) continue;
            const tag = new RegExp(`<${local}[\\s/>]`);
            const use = tag.exec(code);
            if (use) out.push(`${f}:${lineOf(src, use.index)}: <${local}> comes from "${m[2]}"; draw it with a ui/ component (add one there if none fits)`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "nsh-ui",
    why: "A control nsh-ui has is nsh-ui's: ui/ composes it, and draws on nsh/base only what nsh-ui has no component for.",
    check(files) {
      // The system's own menus, alert and context menu, and iOS's page sheets: nsh-ui sends an app to nsh/base for these.
      const allowed = new Set(["AlertDialog", "ContextMenu", "Dialog", "MenuButton"]);
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!f.startsWith(`${APP}/ui/`) || !isSource(f)) continue;
        for (const m of stripComments(src).matchAll(/import\s+\{([^}]*)\}\s+from\s+"nsh\/base"/g)) {
          for (const raw of m[1].split(",")) {
            const part = raw.trim();
            const name = part.split(/\s+as\s+/)[0];
            if (part && !part.startsWith("type ") && !allowed.has(name)) out.push(`${f}:${lineOf(src, m.index!)}: ${name} comes from "nsh/base"; use nsh-ui's`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "reduced-motion",
    why: "Every class transition is switched off with reduced motion.",
    check(files) {
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!isSource(f) || isTest(f)) continue;
        for (const { text, index } of literals(src)) {
          if (/(^|\s)transition(-(?!none)[a-z]+)?(\s|$)/.test(text) && !text.includes("motion-reduce:transition-none")) {
            out.push(`${f}:${lineOf(src, index)}: "${text.trim().slice(0, 60)}" transitions without motion-reduce:transition-none`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "ease-tokens",
    why: "An ease-* class that isn't a curve in nsh.json silently does nothing.",
    check(files) {
      const eases = new Set([...TAILWIND_EASES, ...Object.keys(readJson(files, `${APP}/nsh.json`).tailwind?.ease ?? {})]);
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!isSource(f) || isTest(f)) continue;
        for (const { text, index } of literals(src)) {
          for (const m of text.matchAll(/(?:^|[\s:])ease-([a-z0-9-]+)(\[[^\]]*\])?/g)) {
            if (m[1] === "spring-" || m[1] === "spring") continue; // ease-spring-[stiffness,damping]
            if (!eases.has(m[1])) out.push(`${f}:${lineOf(src, index)}: ease-${m[1]} is not a curve (nsh.json tailwind.ease: ${[...eases].join(", ")})`);
          }
        }
      }
      return out;
    },
  },
  {
    id: "icons",
    why: "Every icon is a Lucide SVG in assets/icons, listed once in ui/icons.ts.",
    check(files) {
      const out: string[] = [];
      const svgs = [...files.keys()].filter((f) => f.startsWith(`${APP}/assets/icons/`) && f.endsWith(".svg")).map((f) => f.split("/").pop()!);
      const registry = files.get(`${APP}/ui/icons.ts`) ?? "";
      const imported = [...registry.matchAll(/from "\.\.\/assets\/icons\/([^"]+\.svg)"/g)].map((m) => m[1]);
      for (const s of svgs) if (!imported.includes(s)) out.push(`${APP}/assets/icons/${s}: not imported in ui/icons.ts`);
      for (const s of imported) if (!svgs.includes(s)) out.push(`${APP}/ui/icons.ts: imports ${s}, which is not in assets/icons`);
      for (const [f, src] of files) {
        if (!isSource(f) || !f.endsWith(".tsx") || isTest(f)) continue;
        for (const { text, index } of literals(src)) {
          if (GLYPH_ICONS.test(text)) out.push(`${f}:${lineOf(src, index)}: "${text.slice(0, 40)}" draws an icon as a character; use <Icon>`);
        }
        const code = stripComments(src);
        for (const m of code.matchAll(/>([^<>{}\n]*)</g)) {
          if (GLYPH_ICONS.test(m[1])) out.push(`${f}:${lineOf(src, m.index!)}: JSX text "${m[1].trim()}" draws an icon as a character; use <Icon>`);
        }
      }
      return out;
    },
  },
  {
    id: "one-lightbox",
    why: "One lightbox for the app, mounted beside the toasts: recycled list cells would take one with them.",
    check(files) {
      const out: string[] = [];
      const where = (tag: string) =>
        [...files].filter(([f]) => isSource(f) && !isTest(f) && !f.startsWith(`${APP}/ui/`) && !f.endsWith("pages/Gallery.tsx"))
          .flatMap(([f, src]) => [...stripComments(src).matchAll(new RegExp(`<${tag}[\\s/>]`, "g"))].map((m) => `${f}:${lineOf(src, m.index!)}`));
      const lightbox = where("Lightbox"), viewer = where("PictureViewer");
      if (lightbox.length !== 1) out.push(`<Lightbox> is drawn ${lightbox.length} times (${lightbox.join(", ")}); open pictures with PictureViewer`);
      if (viewer.length !== 1) out.push(`<PictureViewer> is mounted ${viewer.length} times (${viewer.join(", ")}); it belongs once, in App.tsx`);
      return out;
    },
  },
  {
    id: "theme",
    why: "The radius scale nests (tight < radius < inner < card < panel), and a raised selection sits lighter than its well.",
    check(files) {
      const out: string[] = [];
      const vars = readJson(files, `${APP}/theme.json`).cssVars;
      const order = ["radius-tight", "radius", "radius-inner", "radius-card", "radius-panel"];
      const px = order.map((k) => parseFloat(vars.theme[k]));
      for (let i = 1; i < px.length; i++) {
        if (!(px[i] > px[i - 1])) out.push(`${APP}/theme.json: ${order[i]} (${px[i]}) must be larger than ${order[i - 1]} (${px[i - 1]})`);
      }
      for (const mode of ["light", "dark"]) {
        const { raised, well } = vars[mode];
        if (!(luminance(raised) > luminance(well))) out.push(`${APP}/theme.json: ${mode} raised ${raised} is not lighter than well ${well}`);
        for (const k of Object.keys(vars.light)) if (!(k in vars[mode === "light" ? "dark" : "light"])) out.push(`${APP}/theme.json: ${k} is set for ${mode} only`);
      }
      return [...new Set(out)];
    },
  },
  {
    id: "doc-links",
    why: "Prose that names a file must name one that exists.",
    check(files) {
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!f.endsWith(".md") || f.startsWith(".agents/") || f.startsWith(".claude/")) continue;
        for (const m of src.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
          const target = m[1];
          if (/^[a-z]+:/.test(target)) continue;
          const path = join(dirname(f), target).replace(/\/$/, "");
          if (!files.has(path) && ![...files.keys()].some((k) => k.startsWith(path + "/"))) out.push(`${f}:${lineOf(src, m.index!)}: link to ${target}, which doesn't exist`);
        }
      }
      return out;
    },
  },
  {
    id: "store-writes",
    why: "Memo writes go through store/memos.ts, which keeps them in the outbox when the server can't take them.",
    check(files) {
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!isSource(f) || isTest(f) || /^MemosNSH\/(store|api)\//.test(f)) continue;
        for (const m of stripComments(src).matchAll(/\.(createMemo|updateMemo|deleteMemo|setMemoAttachments)\(/g)) {
          out.push(`${f}:${lineOf(src, m.index!)}: .${m[1]}() on the backend skips the outbox; call ${m[1]} from store/memos.ts`);
        }
      }
      return out;
    },
  },
  {
    id: "text-budget",
    why: "Agent instructions and skills stay small: a rule that can be checked belongs in this file, and more text must first win an ablation eval.",
    check(files) {
      const BUDGET = 2048;
      const agentText = [...files.keys()].filter((f) => /^(AGENTS|CLAUDE)\.md$|^\.(agents|claude|cursor)\/|(^|\/)SKILL\.md$/.test(f));
      const bytes = agentText.reduce((n, f) => n + Buffer.byteLength(files.get(f) ?? ""), 0);
      return bytes > BUDGET ? [`${agentText.join(", ")}: ${bytes} bytes of agent instructions, over the ${BUDGET}-byte budget`] : [];
    },
  },
  {
    id: "nsh-version",
    why: "Docs name the NSH the app is built on (nsh.json), not an older one.",
    check(files) {
      const range = String(readJson(files, `${APP}/nsh.json`).nsh); // ">=0.12, <0.13"
      const minor = /(\d+\.\d+)/.exec(range)?.[1];
      const out: string[] = [];
      for (const [f, src] of files) {
        if (!f.endsWith(".md") || f.startsWith(".agents/") || f.startsWith(".claude/")) continue;
        for (const m of src.matchAll(/(?:NSH|Native Shell\]\([^)]*\))\s+\**(\d+\.\d+)(?:\.\d+)?\**/g)) {
          if (m[1] !== minor) out.push(`${f}:${lineOf(src, m.index!)}: says NSH ${m[1]}; nsh.json is ${range}`);
        }
      }
      return out;
    },
  },
];

// ── running ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Every tracked file (plus untracked, unignored ones): text for the kinds the rules read, "" for the rest. */
function load(root: string): Files {
  const files: Files = new Map();
  const list = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root }).stdout.toString();
  for (const f of list.split("\n").filter(Boolean)) {
    if (!existsSync(join(root, f)) || statSync(join(root, f)).isDirectory()) continue;
    files.set(f, /\.(tsx?|json|md)$/.test(f) ? readFileSync(join(root, f), "utf8") : "");
  }
  return files;
}

function run(files: Files): number {
  let failures = 0;
  for (const rule of rules) {
    const found = rule.check(files);
    failures += found.length;
    for (const v of found) console.log(`✗ [${rule.id}] ${v}\n    ${rule.why}`);
  }
  console.log(failures ? `\n${failures} convention violation(s)` : `✓ ${rules.length} conventions hold`);
  return failures;
}

/** Each rule must flag a known-bad change to the real tree, or it isn't checking anything. */
function selfTest(root: string): number {
  const base = load(root);
  const mutate = (path: string, fn: (s: string) => string): Files => new Map(base).set(path, fn(base.get(path) ?? ""));
  const cases: Record<string, Files> = {
    "ui-layer": mutate(`${APP}/components/TagList.tsx`, (s) => `import { Switch } from "nsh";\nconst x = <Switch />;\n${s}`),
    "nsh-ui": mutate(`${APP}/ui/Button.tsx`, (s) => `import { Switch } from "nsh/base";\n${s}`),
    "reduced-motion": mutate(`${APP}/ui/Button.tsx`, (s) => `${s}\nconst bad = "transition-opacity duration-240";\n`),
    "ease-tokens": mutate(`${APP}/ui/Button.tsx`, (s) => `${s}\nconst bad = "transition ease-bouncy motion-reduce:transition-none";\n`),
    "icons": mutate(`${APP}/components/TagList.tsx`, (s) => `${s}\nconst close = <Text>✕</Text>;\n`),
    "one-lightbox": mutate(`${APP}/components/MemoCard.tsx`, (s) => `${s}\nconst lb = <Lightbox />;\n`),
    "theme": mutate(`${APP}/theme.json`, (s) => s.replace(/"radius-card":\s*"16px"/, '"radius-card": "4px"')),
    "doc-links": mutate("README.md", (s) => `${s}\n[gone](MemosNSH/NOPE.md)\n`),
    "store-writes": mutate(`${APP}/components/TagList.tsx`, (s) => `${s}\nvoid backend()!.updateMemo("memos/x", {});\n`),
    "text-budget": mutate(".agents/skills/animate/SKILL.md", () => "# A skill\n" + "Advice no check enforces.\n".repeat(90)),
    "nsh-version": mutate("README.md", (s) => `${s}\nBuilt on NSH 0.7.\n`),
  };
  let broken = 0;
  for (const rule of rules) {
    const fixture = cases[rule.id];
    const before = rule.check(base).length;
    const after = fixture ? rule.check(fixture).length : 0;
    const ok = fixture !== undefined && before === 0 && after > before;
    if (!ok) broken++;
    console.log(`${ok ? "✓" : "✗"} ${rule.id}: ${before} on the tree, ${after} on its bad fixture`);
  }
  return broken;
}

const root = resolve(import.meta.dir, "..");
if (!existsSync(join(root, APP))) throw new Error(`run from the repo: ${APP}/ not found under ${root}`);
process.exit(process.argv.includes("--self-test") ? selfTest(root) : run(load(root)) ? 1 : 0);
