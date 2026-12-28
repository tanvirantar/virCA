# Image Attach

Attach a screenshot or photo in the Web UI composer (Image button) or with `virCA run "..." --image shot.png`. The image is sent to the model as an image part for providers with vision support. Providers without vision return a clear error. The image is stored under `.virCA/images/` and referenced by the session.
