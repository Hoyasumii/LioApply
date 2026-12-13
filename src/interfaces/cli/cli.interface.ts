export type CliCommandName =
  | 'search'
  | 'cv'
  | 'apply'
  | 'listen'
  | 'mcp'
  | 'help'
  | 'version'
  | 'unknown';

export interface CliParseOptions {
  defaultCommand?: 'help' | 'search';
}

export type ParsedCliCommand =
  | { command: 'search' | 'listen' | 'mcp' | 'help' | 'version' }
  | { command: 'cv'; target: string }
  | { command: 'apply'; target: string; confirm: boolean }
  | { command: 'unknown'; unknownArg: string };
