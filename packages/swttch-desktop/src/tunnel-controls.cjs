// Desktop owns host routing; the original backend owns tunnels, pairing and OS sleep guards.
function createTunnelControls(request, getPort) {
  let operation = null, event = null;
  const call = async (type, payload = {}) => {
    const result = await request(type, payload);
    if (result.status !== 'ok') throw new Error(result.error || 'Tunnel request failed.');
    return result;
  };
  const controls = {
    async read() {
      const [state, prerequisites] = await Promise.all([call('GET_TUNNEL_STATUS'), call('GET_TUNNEL_PREREQS')]);
      if (state.tunnel?.enabled && state.tunnel.url && operation === 'connecting') operation = null;
      return {...state, prerequisites, operation, event};
    },
    async update(enabled) {
      event = null; operation = enabled ? 'connecting' : null;
      try { await call(enabled ? 'TUNNEL_START' : 'TUNNEL_STOP', enabled ? {port:getPort()} : {}); }
      catch (error) { operation = null; throw error; }
      return controls.read();
    },
    async sleep(enabled) { await call(enabled ? 'SLEEP_GUARD_ENABLE' : 'SLEEP_GUARD_DISABLE'); return controls.read(); },
    pair: () => call('ISSUE_TUNNEL_PAIRING'),
    async install() {
      event = null; operation = 'installing';
      try { await call('INSTALL_CLOUDFLARED'); } catch (error) { operation = null; throw error; }
      return controls.read();
    },
    event(type, payload) {
      event = payload;
      if (type === 'TUNNEL_STATUS') operation = null;
      if (type === 'CLOUDFLARED_INSTALL_STATUS') {
        operation = null;
        if (payload.status === 'installed') void controls.update(true).catch(error => {event = {error:error.message};});
      }
    },
  };
  return controls;
}
module.exports = {createTunnelControls};
