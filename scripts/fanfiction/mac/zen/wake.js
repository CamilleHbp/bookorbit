const ticket = /^#bookorbit-([0-9a-f]{32})$/.exec(location.hash)?.[1];
if (ticket && window.top === window) browser.runtime.sendMessage({ ticket });
