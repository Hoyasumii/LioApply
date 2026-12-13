#!/usr/bin/env node
import { runCliEntry } from './cli/router';

void runCliEntry(process.argv.slice(2), 'help');
