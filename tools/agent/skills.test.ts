import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  packagedProductPlausibility,
  validatePackagedProductImport,
} from '../../supabase/functions/_shared/domain/packaged-product-import.ts';
import { PackagedProductImportSchema } from '../../supabase/functions/_shared/domain/schemas.ts';
import { checkReceipt } from '../../supabase/functions/agent-api/receipt-check.ts';
// @ts-expect-error the CLI is plain JavaScript, so that it runs without a build
import { COMMANDS } from './lib/commands.mjs';

// An unattended run follows these texts literally, so what they show has to work.

const SKILLS = new URL('../../.claude/skills/', import.meta.url);
const commands = COMMANDS as Record<string, { options?: Record<string, unknown> }>;
const skillFiles = readdirSync(fileURLToPath(SKILLS), { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.md'));
const read = (file: string) => readFileSync(new URL(file, SKILLS), 'utf8');
const jsonOf = (file: string) =>
  JSON.parse(/```json\n([\s\S]*?)\n```/.exec(read(file))![1]!) as Record<string, unknown>;

/** Every `ft …` in code, each as its words, a shell line continuation joined. */
function invocations(markdown: string): string[] {
  const code = [
    ...markdown.matchAll(/```bash\n([\s\S]*?)```/g),
    ...markdown.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`]+)`/g),
  ].flatMap((match) => match[1]!.replace(/\\\n\s*/g, '').split('\n'));
  return code.map((line) => line.trim()).filter((line) => line.startsWith('ft '));
}

describe('skills', () => {
  it.each(skillFiles.filter((file) => file.endsWith('SKILL.md')))('%s has a header', (file) => {
    const [, name, description] =
      /^---\nname: ([a-z-]+)\ndescription: (.+)\n---\n/.exec(read(file)) ?? [];
    expect(file).toBe(`${String(name)}/SKILL.md`);
    expect(description!.length).toBeLessThanOrEqual(1024);
  });

  it.each(skillFiles)('%s names only commands and options that exist', (file) => {
    for (const line of invocations(read(file))) {
      const words = line.split(/\s+/).slice(1);
      if (words[0] === 'help') continue;
      const name = [words.slice(0, 2).join(' '), words[0]!].find((key) => key in commands);
      expect(name, line).toBeDefined();
      const known = Object.keys(commands[name!]!.options ?? {});
      const used = [...line.matchAll(/\s--([a-z-]+)/g)].map((match) => match[1]);
      expect(known, line).toEqual(expect.arrayContaining(used));
    }
  });

  it('shows advice items of the shape the door takes', () => {
    const [item] = jsonOf('household-run/SKILL.md') as unknown as Record<string, unknown>[];
    expect(Object.keys(item!)).toEqual(['text', 'item_id', 'store']);
  });

  it('shows a receipt the import accepts', () => {
    const receipt = jsonOf('recognise-receipts/SKILL.md');
    expect(checkReceipt(receipt)).toMatchObject({ ok: true, problems: [], warnings: [] });
  });

  it('shows a card the door accepts', () => {
    const card = PackagedProductImportSchema.parse(jsonOf('product-cards-web/card-format.md'));
    const context = {
      categories: [card.category],
      families: [{ id: card.product_family_id! }],
      variants: [],
      existingByBarcode: new Map(),
      existingNamesWithoutBarcode: new Map(),
    };
    expect(validatePackagedProductImport(card, context)).toEqual({ errors: [], warnings: [] });
    expect(packagedProductPlausibility(card)).toEqual({ errors: [], warnings: [] });
  });
});
