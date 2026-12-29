import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { createApi } from './api.mjs';
import { COMMANDS, GROUPS } from './commands.mjs';
import { CliError } from './errors.mjs';

/** Another run is working: the caller has to stop, so a shell chain stops too. */
const EXIT_BUSY = 3;

export async function main(argv, io = {}) {
  const context = {
    env: io.env ?? process.env,
    fetch: io.fetch ?? globalThis.fetch,
    sleep: io.sleep ?? delay,
    out: io.out ?? ((text) => process.stdout.write(`${text}\n`)),
    err: io.err ?? ((text) => process.stderr.write(`${text}\n`)),
  };
  try {
    if (argv.length === 0 || argv.some((part) => ['help', '--help', '-h'].includes(part))) {
      context.out(help(argv.filter((part) => !part.startsWith('-') && part !== 'help')));
      return 0;
    }
    const [name, command, rest] = findCommand(argv);
    const { values, positionals } = readArguments(name, command, rest);
    const result = await command.run({
      api: createApi(context),
      options: values,
      args: positionals,
      readJson,
      readText,
      writeJson: (file, value) => writeFile(file, `${render(value)}\n`),
    });
    context.out(render(result));
    if (result.busy === true) return EXIT_BUSY;
    return result.failed > 0 ? 1 : 0;
  } catch (error) {
    if (!(error instanceof CliError)) {
      context.err(
        render({ error: { code: 'unexpected', message: String(error?.stack ?? error) } }),
      );
      return 1;
    }
    context.err(
      render({
        error: {
          code: error.code,
          message: error.message,
          ...(error.next ? { next: error.next } : {}),
        },
        ...error.details,
      }),
    );
    return 1;
  }
}

function findCommand(argv) {
  for (const length of [2, 1]) {
    const name = argv.slice(0, length).join(' ');
    if (Object.hasOwn(COMMANDS, name)) return [name, COMMANDS[name], argv.slice(length)];
  }
  throw new CliError(
    'usage',
    `Unknown command "${argv.slice(0, 2).join(' ')}"`,
    'node tools/agent/ft.mjs help',
  );
}

function readArguments(name, command, rest) {
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      options: command.options ?? {},
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    throw new CliError('usage', error.message, `ft ${name} ${command.usage}`);
  }
  const [min, max] = command.positionals ?? [0, 0];
  const missing = (command.required ?? []).filter((option) => parsed.values[option] == null);
  if (parsed.positionals.length < min || parsed.positionals.length > max || missing.length > 0) {
    throw new CliError(
      'usage',
      missing.length > 0
        ? `Missing ${missing.map((option) => `--${option}`).join(', ')}`
        : 'Wrong number of arguments',
      `ft ${name} ${command.usage}`.trim(),
    );
  }
  return parsed;
}

async function readText(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    throw new CliError('file', `Cannot read ${file}: ${error.code ?? error.message}`);
  }
}

async function readJson(file) {
  const text = await readText(file);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new CliError('file', `${file} is not valid JSON: ${error.message}`);
  }
}

/** Valid JSON that stays short: one line per field, and one per element of a list. */
export function render(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value);
  const lines = Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .map(([key, entry]) =>
      Array.isArray(entry) && entry.length > 0 && typeof entry[0] === 'object'
        ? `${JSON.stringify(key)}: [\n${entry.map((item) => `  ${JSON.stringify(item)}`).join(',\n')}\n]`
        : `${JSON.stringify(key)}: ${JSON.stringify(entry)}`,
    );
  return `{\n${lines.join(',\n')}\n}`;
}

export function help(topic = []) {
  const wanted = topic.join(' ');
  const names = Object.keys(COMMANDS).filter(
    (name) => !wanted || name === wanted || name.startsWith(`${wanted} `),
  );
  if (names.length === 0) {
    throw new CliError('usage', `No help for "${wanted}"`, 'node tools/agent/ft.mjs help');
  }
  const describe = (name) => {
    const { usage, summary, notes } = COMMANDS[name];
    return [
      `  ft ${name}${usage ? ` ${usage}` : ''}`,
      `      ${summary}`,
      ...(wanted && notes ? notes.map((note) => `      ${note}`) : []),
    ].join('\n');
  };
  if (wanted) return names.map(describe).join('\n');
  return [
    'ft: the household finance app, for an unattended agent. Run as: node tools/agent/ft.mjs <command>',
    'Needs FT_AGENT_URL. The token is added by the cloud proxy, or read from FT_AGENT_TOKEN.',
    'Output: JSON. Failure: exit code 1 and',
    '{"error": {"code", "message", "next"}} on stderr. Every write is safe to repeat.',
    'Writes need an open run: "ft start" first, "ft finish" last. Exit code 3: another run is busy, stop.',
    ...Object.entries(GROUPS).map(([title, group]) =>
      [``, title, ...names.filter((name) => COMMANDS[name].group === group).map(describe)].join(
        '\n',
      ),
    ),
    '',
    'More about one command: ft help receipts submit',
  ].join('\n');
}
