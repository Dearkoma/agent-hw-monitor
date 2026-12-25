import { Plugin, usePlugin } from '@opencode/plugin/tui';
import { For, Show, createSignal, onCleanup } from 'solid-js';
import { loadConfig } from '../../core/config.ts';
import { buildMonitorView } from './view.ts';

const [selected, setSelected] = createSignal(1);

function useTicker(ms: number): () => number {
  const [tick, setTick] = createSignal(0);
  const timer = setInterval(() => setTick((t) => t + 1), ms);
  onCleanup(() => clearInterval(timer));
  return tick;
}

function MonitorSidebar(props: { sessionID: string; cwd: string }) {
  const context = usePlugin();
  const tick = useTicker(1000);
  const view = () => {
    tick();
    return buildMonitorView(loadConfig().dataDir, props.cwd, selected());
  };
  return (
    <box flexDirection="column">
      <text fg={context.theme.text.base}>HW Monitor</text>
      <text fg={context.theme.text.base}>{view().statusLine || 'waiting for tool calls'}</text>
      <For each={view().calls}>{(call) => <text fg={context.theme.text.base}>{call.title}</text>}</For>
      <text fg={context.theme.text.base}>/hw &lt;n&gt; full diff + output</text>
    </box>
  );
}

function MonitorPanel(props: { sessionID: string; cwd: string }) {
  const context = usePlugin();
  const tick = useTicker(1000);
  const lines = () => {
    tick();
    return buildMonitorView(loadConfig().dataDir, props.cwd, selected()).detail.split('\n').slice(0, 400);
  };
  return (
    <box flexDirection="column">
      <text fg={context.theme.text.base}>HW Monitor — /hw &lt;n&gt; selects a call</text>
      <For each={lines()}>{(line) => <text fg={context.theme.text.base}>{line}</text>}</For>
    </box>
  );
}

export default Plugin.define({
  id: 'agent-hw-monitor.tui',
  setup(context) {
    const cwd = (): string => context.location?.directory ?? process.cwd();
    context.ui.slot({
      append: 'sidebar.content',
      render: ({ sessionID }) => <MonitorSidebar sessionID={sessionID} cwd={cwd()} />,
    });
    context.ui.slot({
      append: 'session.panel',
      render: (panel) => (
        <Show when={panel.name === 'agent-hw-monitor.panel'}>
          <MonitorPanel sessionID={panel.sessionID} cwd={cwd()} />
        </Show>
      ),
    });
    context.keymap.layer(() => ({
      mode: 'global',
      priority: 10,
      commands: [
        {
          id: 'agent-hw-monitor.open',
          title: 'Open hardware monitor panel',
          group: 'HW Monitor',
          palette: true,
          slash: { name: 'hw', arguments: true },
          suggested: true,
          run: async (input) => {
            const parsed = Number.parseInt((input ?? '').trim(), 10);
            setSelected(Number.isFinite(parsed) && parsed > 0 ? parsed : 1);
            const opened = context.ui.panel.open('agent-hw-monitor.panel');
            if (!opened) {
              context.ui.toast.show({
                message: 'Open a session first to view the hardware monitor panel',
                variant: 'warning',
              });
            }
          },
        },
      ],
    }));
    return () => undefined;
  },
});
