import { parentPort, workerData } from 'node:worker_threads';
import type { ExtractionLimits } from '../domain/extracted-text.ts';
import { extractFileText } from './extract-file.ts';

export type ExtractionTask = { readonly file: Uint8Array; readonly limits: ExtractionLimits };

const { file, limits } = workerData as ExtractionTask;

const ignoreStrayFailure = (): void => undefined;

process.on('unhandledRejection', ignoreStrayFailure);

parentPort?.postMessage(await extractFileText(file, limits));
