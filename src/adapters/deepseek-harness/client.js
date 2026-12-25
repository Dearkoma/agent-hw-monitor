/* DeepSeek Harness (dsh) Web UI client half for agent-hw-monitor.
 * Plain browser JS, self-contained: registers a root main panel and a left sidebar entry.
 */
window.__ModuleLoader__.load({
  id: 'agent-hw-monitor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PANEL_ID = 'agent-hw-monitor';
    const API = '/agent-hw-monitor/api/view';

    function MonitorPanel() {
      const [view, setView] = React.useState(null);
      const [selected, setSelected] = React.useState(1);
      const [error, setError] = React.useState('');

      React.useEffect(() => {
        let alive = true;
        const load = () => {
          fetch(API + '?selected=' + selected)
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error('HTTP ' + res.status))))
            .then((data) => {
              if (!alive) return;
              setView(data);
              setError('');
            })
            .catch((err) => {
              if (alive) setError(String(err && err.message ? err.message : err));
            });
        };
        load();
        const timer = setInterval(load, 1000);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, [selected]);

      const labelStyle = { color: 'var(--dsw-alias-label-primary)' };
      const calls = view && Array.isArray(view.calls) ? view.calls : [];
      return h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            padding: '16px',
            height: '100%',
            overflow: 'auto',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '12px',
            ...labelStyle,
          },
        },
        h('div', { style: { fontSize: '16px', fontWeight: 600 } }, 'Hardware Monitor'),
        h('div', null, view ? view.statusLine || 'waiting for tool calls' : 'loading...'),
        error ? h('div', { style: { color: 'var(--dsw-alias-code-diff-deleted)' } }, error) : null,
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
          calls.map((call) =>
            h(
              'button',
              {
                key: call.id,
                type: 'button',
                onClick: () => setSelected(call.index),
                style: {
                  textAlign: 'left',
                  cursor: 'pointer',
                  padding: '4px 8px',
                  border: '1px solid var(--dsw-alias-border-l2)',
                  borderRadius: '4px',
                  background:
                    view && view.selectedIndex === call.index
                      ? 'var(--dsw-alias-interactive-bg-hover)'
                      : 'var(--dsw-alias-bg-layer-1)',
                  color: 'var(--dsw-alias-label-primary)',
                },
              },
              call.title,
            ),
          ),
        ),
        h(
          'pre',
          {
            style: {
              margin: 0,
              padding: '8px',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              background: 'var(--dsw-alias-bg-layer-2)',
              border: '1px solid var(--dsw-alias-border-l1)',
              borderRadius: '4px',
            },
          },
          view ? view.detail : '',
        ),
      );
    }

    function MonitorIcon() {
      return h(
        'div',
        {
          title: 'Hardware Monitor',
          style: {
            width: '100%',
            height: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '10px',
            fontWeight: 700,
            color: 'var(--dsw-alias-label-primary)',
          },
        },
        'HW',
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: PANEL_ID }, MonitorPanel),
        );
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: PANEL_ID, order: 60, label: () => 'Hardware Monitor' },
            MonitorIcon,
          ),
        );
      },
    };
  },
});
