package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path
local timer, callback, reported, notice, resumed
local network = {}
function network.willRerunWhenConnected(fn)
    callback = fn
    return true
end
package.loaded["bookorbit_wifi_session"] = network
package.loaded["ui/uimanager"] = {
    scheduleIn = function(_, seconds, fn)
        assert(seconds == 50)
        timer = fn
    end,
    unschedule = function(_, fn)
        if timer == fn then timer = nil end
    end,
}
package.loaded.logger = { err = function() end }
package.loaded.bookorbit_toast = { error = function(text) notice = text end }
local wait = require("bookorbit_sync_connection")
local coordinator = require("bookorbit_sync_coordinator").new()
local plugin = {
    runInSyncCoroutine = function(_, fn) fn() end,
    recordSyncError = function(_, event, code) reported = event .. ":" .. code end,
    errorLabel = function(_, code) return code end,
}
local function resume() resumed = (resumed or 0) + 1 end
local outcome
coordinator:submit{
    family = "book_snapshot", async = true,
    run = function(done)
        assert(wait(plugin, "book_sync", resume, function(err)
            outcome = err
            done()
        end))
    end,
}
local next_job = false
coordinator:submit{ family = "sweep", run = function() next_job = true end }
assert(not next_job)
timer()
assert(outcome == "wifi_timeout" and reported == "book_sync:wifi_timeout")
assert(next_job and not coordinator:isBusy())
callback()
assert(not resumed, "a late callback must not upload stale data")

reported = nil
assert(wait(plugin, "sweep", resume))
local expired = timer
callback()
callback()
expired()
assert(not timer and resumed == 1 and not reported)

function network.willRerunWhenConnected(fn) fn() return true end
assert(wait(plugin, "book_sync", resume))
assert(resumed == 2 and not timer)
assert(wait(plugin, "sweep", function() error("failed after reconnect") end))
assert(reported == "sweep:sync_failed")
function network.willRerunWhenConnected(_, opts)
    assert(opts.manual, "quiet manual sync must still manage Wi-Fi")
    return false
end
assert(not wait(plugin, "book_sync", resume, nil, false, true))
assert(not timer)
function network.willRerunWhenConnected() error("radio unavailable") end
assert(wait(plugin, "progress_push", resume, nil, true))
assert(notice == "wifi_timeout" and reported == "progress_push:wifi_timeout")
print("bookorbit_sync_connection_test.lua: ok")
