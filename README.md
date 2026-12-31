# biome-plugin-eslint

> Run ESLint plugins inside Biome

[![npm](https://img.shields.io/npm/v/biome-plugin-eslint)](https://www.npmjs.com/package/biome-plugin-eslint)
[![CI](https://img.shields.io/github/actions/workflow/status/betterlib/biome-plugin-eslint/ci.yml?branch=main&label=CI)](https://github.com/betterlib/biome-plugin-eslint/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)](#license)
[![ESLint](https://img.shields.io/github/package-json/dependency-version/betterlib/biome-plugin-eslint/peer/eslint?logo=eslint&label=ESLint)](#requirements)
[![Biome](https://img.shields.io/github/package-json/dependency-version/betterlib/biome-plugin-eslint/peer/@biomejs/biome?logo=biome&label=Biome)](#requirements)
[![Node.js](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fbetterlib%2Fbiome-plugin-eslint%2Fmain%2Fpackage.json&query=%24.engines.node&logo=nodedotjs&label=Node.js)](#requirements)

> [!WARNING]
> This project is experimental.

## Usage

Install the package next to ESLint and Biome:

```sh
npm install --save-dev biome-plugin-eslint eslint @biomejs/biome
```

Build the plugin before every `biome lint` in `package.json`. It is then always up to date with your ESLint flat config and your ESLint plugins:

```json
{
  "scripts": {
    "lint": "biome-plugin-eslint && biome lint"
  }
}
```

Add the plugin to `biome.json`, and keep Biome from checking and formatting the generated file:

```json
{
  "files": {
    "includes": ["**", "!biome-eslint.js"]
  },
  "plugins": ["./biome-eslint.js"]
}
```

Add `biome-eslint.js` to `.gitignore`, then run `npm run lint`.

Biome reports an error while the plugin file is missing, so build it once after cloning, before you open the project in an editor. You can run `biome-plugin-eslint` in the `prepare` script to do that on `npm install`, but `npm ci --omit=dev` then fails, because it runs `prepare` without installing the package.

Building takes about 1 second, or about 6 seconds with typescript-eslint. Pass `--quiet` to print only warnings and errors. Run `npx biome-plugin-eslint --help` for all options.

The build runs your ESLint config in Node.js, and Biome runs it again. For that, the plugin file contains:

- The environment variables that the config names, such as `process.env.CI`, with their values during the build.
- The files outside `node_modules` that the config read with `readFileSync()`, such as `.gitignore`. Files like `.env` are left out, because they often contain secrets.

Rebuild the plugin when they change, and do not publish it if they contain secrets.

The command lists the rules it leaves out:

- Rules that Biome implements itself. Enable them in your Biome config, or pass `--keep-biome-rules` to run them in ESLint. Their ESLint options do not carry over, so set the options in your Biome config too. `biome migrate eslint` converts some of them.
- Rules that need type information, which Biome does not provide to plugins.
- Rules that only apply to other files, such as JSON, CSS or Markdown. Biome only passes JavaScript and TypeScript to plugins, and does not run ESLint processors.

## Fixes

`biome lint --write` and editors apply the fixes of ESLint rules, as `eslint --fix` does. All of them count as safe fixes in Biome.

If a file has more than 10 problems with a fix, the fix of the first one fixes the whole file, because Biome checks the file again after each fix.

## Compatibility

The [compatibility table](./docs/compatibility.md) shows how the rules of popular ESLint plugins behave inside Biome compared with Node.js.

## TypeScript

TypeScript support is experimental. Set up [typescript-eslint](https://typescript-eslint.io) in your ESLint config as usual, and the plugin checks `.ts`, `.tsx` and `.d.ts` files with it.

- Every run takes about 10 seconds longer, because the plugin contains the TypeScript compiler. It then checks files much more slowly than ESLint in Node.js.
- Rules that need type information are left out. The parser options `project` and `projectService` have no effect.

## Vue, Svelte and Astro

Biome passes only the scripts of `.vue`, `.svelte` and `.astro` files to plugins, not the templates. If a file has several scripts, it passes only the first one, unless you set `html.experimentalFullSupportEnabled` to `true` in `biome.json`. To avoid wrong reports about variables that a template uses:

- `no-unused-vars` and similar rules treat all top-level variables of a script as used. They still report unused variables inside functions.
- `no-undef`, `no-unassigned-vars` and `prefer-const` are turned off in these files.

Files that contain only a script, such as `.svelte.js`, are checked completely.

The configs of `eslint-plugin-vue`, `eslint-plugin-svelte` and `eslint-plugin-astro` work, but their rules only see the script:

- Rules about templates and styles report nothing.
- Rules that need to know about `<script setup>`, such as those about `defineProps()`, report nothing.
- The rules of `eslint-plugin-astro` report nothing. Other rules check the scripts of `.astro` files.
- `eslint-plugin-svelte` cannot read `package.json` to detect SvelteKit, so Biome shows a warning that its rules may miss problems. It also does not read `svelte.config.js` by itself. Import that file in your ESLint config and pass it as `parserOptions.svelteConfig`.

For scripts in TypeScript, set `parserOptions.parser` to the parser of typescript-eslint, as in Node.js.

## Memory

Biome loads the plugin once per thread and uses one thread per CPU by default, so memory grows with the number of threads. Plugins that contain the TypeScript compiler, such as typescript-eslint and `eslint-plugin-sonarjs`, need about 1 GB per thread.

Use fewer threads if memory runs short:

- `biome ci`: Pass `--threads=4`.
- `biome lint`: Set the environment variable `RAYON_NUM_THREADS` to `4`. Biome does not document this variable, so a later release may ignore it.

With a small plugin on a PC with 12 CPUs, 4 threads used 0.4 GB instead of 1.1 GB and were not slower. The [compatibility table](./docs/compatibility.md) lists the memory that each plugin needs.

## Limitations

- Suggestions of ESLint rules are not offered, only fixes.
- A file without any code, such as one with only comments, is not fixed.
- Biome can only point to a whole token or comment. If ESLint reports a place inside one, the message ends with the exact position, such as `(regexp/no-dupe-disjunctions at 12:34)`.
- Linting is several times slower than running ESLint in Node.js, because Biome's JavaScript engine has no JIT compiler. Leaving rules to Biome shortens the run.
- Rules that need Node.js do not work, for example when they read files of your project with `node:fs` or look for imported files like `import-x/no-unresolved`. Biome then reports an error for the rule, or a warning if the rule continues without the missing feature and may be incomplete or wrong. If you do not need the rule, turn it off in your ESLint config. The command lists the packages that import such modules. `node:path`, `node:process` and parts of `node:assert`, `node:module`, `node:net`, `node:os`, `node:url` and `node:util` work.
- Rules that sort text use the English order, whatever the language of your system. A rule fails if it asks for the order of a language that sorts differently, such as Swedish.
- Comments like `/* eslint-disable */` that name no rule are not reported as unused if the plugin leaves out a rule that applies to the file.
- Comments like `/* eslint rule: "error" */` cannot turn on every rule, because the plugin leaves out rules that your ESLint config does not enable. Biome then reports an error for the rule. Enable it in the config, for example only for some files, and rebuild.
- The other rules still run when one fails, but ESLint checks the file again without the rules that failed.
- Editors keep using the old plugin after a rebuild, or mix diagnostics of the old and the new one, because Biome does not watch plugin files. Save `biome.json` again, even without a change, or restart Biome (**Biome: Restart** in VS Code).
- ESLint does not check files with very deep nesting or very long expressions, because Biome's JavaScript engine limits recursion. Biome then reports an error for the file. Up to about 20 nested callbacks, 200 chained calls like `a.b().c()`, 200 `else if` branches and 400 operands of `+` work. With typescript-eslint, the numbers are about 15, 60, 125 and 150.

## Requirements

- Node.js **18**, **20**, **22**, or **24** and later
- Biome **2.6.9** or a later **2.x** release
- ESLint **9.11** or a later **9.x** release, or any **10.x** release

> [!WARNING]
> The Node.js versions you can use depend on your ESLint version. ESLint 10 does not support Node.js 18.
>   
> | ESLint | Node.js |
> |---|---|
> | 9.x | `^18.18.0 \|\| ^20.9.0 \|\| ^22.0.0 \|\| >=24.0.0` |
> | 10.x | `^20.19.0 \|\| ^22.13.0 \|\| >=24.0.0` |

CI tests the oldest supported Biome release and the one pinned in [package.json](./package.json). Biome's JavaScript plugins are a developer preview, so even a patch release of Biome can break this package.

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](./CONTRIBUTING.md) for details.

## License

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.
