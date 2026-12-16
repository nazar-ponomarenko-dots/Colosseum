-- Minimal custom "&look" analog: returns an image to the model.
return {
  name = "chart-vision",
  description = "Custom vision command example",
  enabled = true,
  commands = {
    snapshot = {
      signature = "&snapshot <url-or-path>", description = "Attach an image for the model to see.", header = true, body = false, timeout = 30,
      run = function(ctx)
        colo.attach_image(ctx.arg, "auto")
        return colo.ok("image attached: " .. ctx.arg)
      end
    }
  }
}
