import { render } from "@opentui/solid";
import type { JSX } from "solid-js";

export interface AppShellProps {
  readonly title: string;
  readonly runtimeIds: readonly string[];
}

export function AppShell(props: AppShellProps): JSX.Element {
  return (
    <box flexDirection="column" width="100%" height="100%" padding={1}>
      <text>{props.title}</text>
      <text>{`Runtimes: ${props.runtimeIds.join(", ")}`}</text>
    </box>
  );
}

export async function mountAppShell(props: AppShellProps): Promise<void> {
  await render(() => <AppShell title={props.title} runtimeIds={props.runtimeIds} />);
}
