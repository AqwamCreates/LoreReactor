/** Messages the browser terminal sends to the host over `/terminal`. */
export interface TerminalClientMessage {
  type?: 'start' | 'input' | 'resize';
  cols?: number;
  rows?: number;
  data?: string;
}

/** Messages the host sends back. */
export interface TerminalServerMessage {
  type?: 'ready' | 'output' | 'exit';
  data?: string;
  exitCode?: number;
}
