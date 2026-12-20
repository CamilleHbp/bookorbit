-- Proves persistent plugin state is published atomically and retains the last
-- readable generation instead of relying on LuaSettings' unchecked flush.

package.path = "koreader-plugin/spec/helpers/?.lua;" .. package.path
local runShell = require("run_shell")

local temp_root = os.tmpname()
os.remove(temp_root)
assert(runShell("mkdir -p '" .. temp_root .. "'"))

local function serialize(value)
    if type(value) == "string" then return string.format("%q", value) end
    if type(value) == "number" or type(value) == "boolean" then return tostring(value) end
    if type(value) ~= "table" then return "nil" end
    local parts = {}
    for key, item in pairs(value) do
        parts[#parts + 1] = "[" .. serialize(key) .. "]=" .. serialize(item)
    end
    return "{" .. table.concat(parts, ",") .. "}"
end

package.loaded["datastorage"] = {
    getSettingsDir = function() return temp_root end,
}
package.loaded["dump"] = function(value)
    return serialize(value)
end
package.loaded["ffi/util"] = {
    fsyncOpenedFile = function() return true end,
    fsyncDirectory = function() return true end,
}
package.loaded["libs/libkoreader-lfs"] = {
    attributes = function(path, attribute)
        local handle = io.open(path, "rb")
        if not handle then return nil end
        handle:close()
        return attribute == "mode" and "file" or { mode = "file" }
    end,
}
package.loaded["luasettings"] = {
    open = function(_, file)
        local data = {}
        local chunk = loadfile(file)
        if chunk then
            local ok, stored = pcall(chunk)
            if ok and type(stored) == "table" then data = stored end
        end
        return {
            file = file,
            data = data,
            readSetting = function(self, key, default)
                if self.data[key] == nil then self.data[key] = default end
                return self.data[key]
            end,
        }
    end,
}

package.path = "koreader-plugin/bookorbit.koplugin/?.lua;" .. package.path

local BookOrbitState = require("bookorbit_state")
local state = BookOrbitState.open()
local state_path = temp_root .. "/bookorbit_sync_state.lua"

state.global.marker = "first"
state:flush()
assert(loadfile(state_path)().global.marker == "first", "first generation is readable")
assert(io.open(state_path .. ".bookorbit.tmp", "rb") == nil, "temporary state is consumed")

state.global.marker = "second"
state:flush()
assert(loadfile(state_path)().global.marker == "second", "new generation is published")
assert(loadfile(state_path .. ".old")().global.marker == "first", "previous generation is retained")

local first_copy, other_copy = temp_root .. "/first.epub", temp_root .. "/second.epub"
assert(io.open(first_copy, "wb")):close()
assert(io.open(other_copy, "wb")):close()
state:rememberFile(first_copy, "same")
assert(not state:hasOtherCopy("same", first_copy), "a unique local file permits complete-key deletion checks")
state:rememberFile(other_copy, "same")
assert(state:hasOtherCopy("same", first_copy), "newly discovered copies invalidate the digest index")
state:repairFileIdentity(other_copy, "same", "different")
assert(not state:hasOtherCopy("same", first_copy), "changed file identities remove false duplicate matches")
state:rememberFile(other_copy, "same")
os.remove(other_copy)
assert(not state:hasOtherCopy("same", first_copy), "missing historical paths do not disable deletion checks")
local Manager = require("bookorbit_state_manager")
assert(Manager.reserveInventorySequence() == 1)
assert(loadfile(state_path)().global.copyInventorySequence == 1)
assert(Manager.reserveInventorySequence(50) == 50)
assert(loadfile(state_path)().global.copyInventorySequence == 50)
local rename = os.rename
os.rename = function(from, to)
    if from == state_path .. ".bookorbit.tmp" then return nil, "publication failed" end
    return rename(from, to)
end
assert(Manager.reserveInventorySequence() == nil, "failed persistence cannot reserve a network sequence")
os.rename = rename
assert(loadfile(state_path)().global.copyInventorySequence == 50)
local next_sequence = assert(Manager.reserveInventorySequence())
assert(next_sequence > 50 and loadfile(state_path)().global.copyInventorySequence == next_sequence)

local sync = package.loaded["ffi/util"]
sync.fsyncOpenedFile = function() return false, "disk sync failed" end
assert(Manager.reserveInventorySequence() == nil, "false fsync cannot acknowledge durable state")
assert(loadfile(state_path)().global.copyInventorySequence == next_sequence)
sync.fsyncOpenedFile = function() return true end
sync.fsyncDirectory = function() return false, "directory sync failed" end
assert(Manager.reserveInventorySequence() == nil, "failed directory sync cannot acknowledge publication")
sync.fsyncDirectory = function() return true end
local recovered = assert(Manager.reserveInventorySequence())
assert(recovered > next_sequence and loadfile(state_path)().global.copyInventorySequence == recovered)
assert(Manager.reserveReadingSequence(100) == 100, "migrate the prior canonical sequence without reuse")
assert(loadfile(state_path)().global.readingDeviceSequence == 100)
assert(Manager.reserveReadingSequence() == 101)
assert(Manager.reserveReadingSequence(9007199254740992) == nil, "reject inexact counters")

os.execute("rm -rf '" .. temp_root .. "'")

print("bookorbit_state_atomic_flush_test.lua: ok")
