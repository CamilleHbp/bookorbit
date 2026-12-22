local WifiSession = require("bookorbit_wifi_session")
local UIManager = require("ui/uimanager")
local logger = require("logger")

-- KOReader can drop the callback on cancellation, a busy radio or a failed
-- connection. Give its 45-second connectivity check time to finish.
local function waitForConnection(plugin, event, resume, on_failure, interactive, manual)
    local waiting = true
    local function fail(code)
        if on_failure then pcall(on_failure, code) end
        plugin:recordSyncError(event, code)
        if interactive then require("bookorbit_toast").error(plugin:errorLabel(code)) end
    end
    local function timeout()
        if not waiting then return end
        waiting = false
        fail("wifi_timeout")
    end
    local function connected()
        if not waiting then return end
        waiting = false
        UIManager:unschedule(timeout)
        -- Catch errors inside the coroutine, including after a network yield.
        plugin:runInSyncCoroutine(function()
            local ok, err = pcall(resume)
            if not ok then
                logger.err("BookOrbit: could not resume sync:", err)
                fail("sync_failed")
            end
        end)
    end
    local ok, deferred = pcall(WifiSession.willRerunWhenConnected, connected, { manual = manual or interactive })
    if not waiting then return true end
    if not ok then
        logger.err("BookOrbit: could not request Wi-Fi:", deferred)
        timeout()
        return true
    end
    if not deferred then return false end
    UIManager:scheduleIn(50, timeout)
    return true
end

return waitForConnection
