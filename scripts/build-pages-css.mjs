import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';

const inputPath = resolve('apps/dashboard-pages/tailwind.css');
const outputPath = resolve('apps/dashboard-pages/styles.css');

try {
  const input = await readFile(inputPath, 'utf8');
  const result = await postcss([tailwindcss({ base: resolve('apps/dashboard-pages') })]).process(
    input,
    {
      from: inputPath,
      to: outputPath,
    },
  );
  await writeFile(outputPath, result.css);
  console.log(`Built Tailwind CSS: ${outputPath}`);
} catch (error) {
  console.error('Failed to build dashboard Tailwind CSS:', error);
  process.exitCode = 1;
}
