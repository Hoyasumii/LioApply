export type CliCommandName =
  | 'interactive'
  | 'search'
  | 'cv'
  | 'apply'
  | 'start'
  | 'listen'
  | 'mcp'
  | 'help'
  | 'version'
  | 'unknown';

export interface CliParseOptions {
  defaultCommand?: 'help' | 'search' | 'interactive';
}

export type ParsedCliCommand =
  | {
      command:
        | 'interactive'
        | 'search'
        | 'start'
        | 'listen'
        | 'mcp'
        | 'help'
        | 'version';
    }
  | { command: 'cv'; target: string }
  | { command: 'apply'; target: string; confirm: boolean }
  | { command: 'unknown'; unknownArg: string };
