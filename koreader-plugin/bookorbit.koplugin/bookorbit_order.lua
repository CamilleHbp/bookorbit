local Order = {}
local _ = require("bookorbit_gettext")
local UIManager = require("ui/uimanager")
local function info(text)
    UIManager:show(require("ui/widget/infomessage"):new{ text = text })
end

local function choose(title, options)
    local box
    local buttons = {}
    for _, opt in ipairs(options) do
        table.insert(buttons, {{ text = opt[1], callback = function()
            UIManager:close(box)
            opt[2]()
        end }})
    end
    box = require("ui/widget/buttondialog"):new{ title = title, buttons = buttons }
    UIManager:show(box)
end

local function pageFor(doc, title)
    if type(title) ~= "string" or title == "" then return end
    local found
    for _, chapter in ipairs(doc:getToc() or {}) do
        if chapter.title == title then
            if found then return end
            found = chapter.page
        end
    end
    return found
end

function Order.ready(ui)
    local pending = Order.pending
    Order.pending = nil
    if not pending or pending.path ~= ui.document.file then return end
    UIManager:nextTick(function()
        local row = pending.row
        local first = row.format == "pdf" and tonumber(row.start) or pageFor(ui.document, row.firstTitle)
        if not first or first < 1 then
            info(_("Check the chapter in the table of contents.") .. "\n" .. (row.firstTitle or row.start))
            return
        end
        ui:handleEvent(require("ui/event"):new("GotoPage", first))
    end)
end

local function showEntry(catalog, url, row, refresh)
    local label = row.label ~= "" and row.label or row.title
    local details = row.format == "pdf" and row.start .. " - " .. row["end"] or row.firstTitle or row.start
    if row.format == "epub" and row.lastTitle and row.lastTitle ~= row.firstTitle then
        details = details .. " - " .. row.lastTitle
    end
    local opts = {{ _("Book details"), function() catalog:loadBookDetail(row.bookId) end }}
    if not row.missing then
        local path = require("bookorbit_state_manager").onDeviceMaps().byFileId[row.fileId]
        if path then
            table.insert(opts, 1, { _("Open on device"), function()
                if row.start ~= "" then Order.pending = { row = row, path = path } end
                catalog:openDownloadedFile(path)
            end })
        end
        table.insert(opts, { row.done and _("Mark unread") or _("Mark complete"), function()
            local _, err = catalog:fetch(_("Saving…"), function()
                return catalog.client:request("POST", url .. "/progress", {
                    id = row.id, bookId = row.bookId, done = not row.done, resume = "",
                })
            end)
            if err then info(_("Could not save reading progress.")) else refresh() end
        end })
    else
        details = _("Check this edition in BookOrbit.")
    end
    choose(table.concat({label, details, row.instructions}, "\n"), opts)
end

function Order.show(catalog, shelf, offset)
    local url = "/koreader/plugin/catalog/collections/" .. tostring(shelf.id) .. "/order"
    local rows = catalog:fetch(_("Reading order"), function()
        return catalog.client:request("GET", url .. "?offset=" .. offset)
    end)
    if not rows then return info(_("Could not load the reading order.")) end
    local options = {}
    for i, row in ipairs(rows) do
        if i > 5 then break end
        local text = (row.done and "✓ " or "") .. (row.label ~= "" and row.label or row.title)
        table.insert(options, { text, function()
            showEntry(catalog, url, row, function() Order.show(catalog, shelf, offset) end)
        end })
    end
    if offset > 0 then table.insert(options, { _("Previous"), function() Order.show(catalog, shelf, offset - 5) end }) end
    if #rows > 5 then table.insert(options, { _("Next"), function() Order.show(catalog, shelf, offset + 5) end }) end
    if #options == 0 then return info(_("No books in this collection.")) end
    choose(shelf.title, options)
end

function Order.offer(catalog, shelf)
    choose(shelf.title, {
        { _("Books"), function() catalog:loadBooks(catalog:paramsForEntry(shelf.section, shelf), shelf.title, true) end },
        { _("Reading order"), function() Order.show(catalog, shelf, 0) end },
    })
end
return Order
