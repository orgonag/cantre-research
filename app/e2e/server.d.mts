/** Types of server.mjs for the tests that start their own site. */
export type SiteServer = {
  /** The site's address, with its sub-path and a closing slash. */
  readonly url: string;
  close(): Promise<void>;
};

export function startServer(options?: {
  /** The folder with the built app. Default: app/dist. */
  readonly app?: string;
  /** The folder served as `data/`. Default: the committed fixture. */
  readonly data?: string;
  /** The sub-path, with a slash at both ends. Default: '/'. */
  readonly base?: string;
  /** 0, the default, takes any free port. */
  readonly port?: number;
  /** Awaited before each answer; false drops the connection. */
  readonly before?: (path: string) => boolean | Promise<boolean>;
}): Promise<SiteServer>;
