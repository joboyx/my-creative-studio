/**
 * A my-creative-studio project this session used, with what the last probe of its studio
 * page found.
 */
export type StudioProject = {
  /**
   * The absolute project folder (the one that holds `.my-creative-studio/`).
   */
  dir: string;
  /**
   * True while the server in the project's `serve.json` answers `/api/bootstrap` for this
   * project.
   */
  isLive: boolean;
  /**
   * The project name the live page reports (`project.name`).
   */
  name?: string;
  /**
   * The origin of the live studio page, such as `http://127.0.0.1:4321`.
   */
  url?: string;
  /**
   * The id of the newest run the live page lists.
   */
  runId?: string;
  /**
   * The title of the newest run the live page lists.
   */
  runTitle?: string;
};

declare module 'claude-code' {
  interface PluginState {
    'my-creative-studio-links': {
      projects: StudioProject[];
      isHidden: boolean;
    };
  }
}
