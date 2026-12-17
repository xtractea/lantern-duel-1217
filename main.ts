// Lantern Duel hand-in: copy the playable game and its screenshots to the
// output folder and write the dossier the judge reads, using the vendored
// make.fun game library copied unchanged from the kit.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Preflight: refuse to hand in a broken bundle instead of letting the
// dossier builder discover it after a partial copy. The game page must
// exist and be non-trivial, and every screenshot must be a PNG whose
// long edge is at most 1280px (read straight from the IHDR header).
function preflight(): string[] {
  const problems: string[] = [];
  const indexPath = join(root, 'game', 'index.html');
  if (!existsSync(indexPath) || statSync(indexPath).size < 1024) {
    problems.push('game/index.html is missing or implausibly small');
  }
  const shotsDir = join(root, 'screenshots');
  const shots = existsSync(shotsDir)
    ? readdirSync(shotsDir).filter((name) => name.toLowerCase().endsWith('.png')).sort()
    : [];
  if (shots.length === 0) problems.push('no screenshots to hand in');
  if (shots.length > 4) problems.push(`too many screenshots: ${shots.length} > 4`);
  for (const name of shots) {
    const bytes = readFileSync(join(shotsDir, name));
    const isPng = bytes.length > 24 && bytes.subarray(1, 4).toString('latin1') === 'PNG';
    if (!isPng) {
      problems.push(`${name} is not a PNG`);
      continue;
    }
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (Math.max(width, height) > 1280) {
      problems.push(`${name} is ${width}x${height}, long edge over 1280px`);
    }
    if (bytes.length > 262144) {
      problems.push(`${name} is ${bytes.length} bytes, over the 262144 cap`);
    }
  }
  return problems;
}

const problems = preflight();
if (problems.length > 0) {
  console.error('preflight refused:', problems.join('; '));
  process.exit(1);
}

mkdirSync(out, { recursive: true });
cpSync(join(root, 'game'), join(out, 'game'), { recursive: true });
if (existsSync(join(root, 'screenshots'))) {
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  cpSync(join(root, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  // Post-write verification: the dossier must parse back, carry one image
  // per screenshot, and the copied game page must match the source size,
  // so a truncated copy can never pass as a successful hand-in.
  const dossier = JSON.parse(readFileSync(join(out, 'dossier.json'), 'utf8')) as {
    images?: unknown[];
  };
  const copiedShots = readdirSync(join(out, 'screenshots'))
    .filter((name) => name.toLowerCase().endsWith('.png'));
  const sourceBytes = statSync(join(root, 'game', 'index.html')).size;
  const copiedBytes = statSync(join(out, 'game', 'index.html')).size;
  if (!Array.isArray(dossier.images) || dossier.images.length !== copiedShots.length) {
    throw new Error(
      `dossier has ${dossier.images?.length ?? 'no'} images for ${copiedShots.length} screenshots`,
    );
  }
  if (copiedBytes !== sourceBytes) {
    throw new Error(`game copy truncated: ${copiedBytes} of ${sourceBytes} bytes`);
  }
  console.log(
    `Lantern Duel handed in: game (${copiedBytes} bytes), ` +
      `${copiedShots.length} screenshots and dossier written.`,
  );
} catch (err) {
  console.error('dossier refused:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
