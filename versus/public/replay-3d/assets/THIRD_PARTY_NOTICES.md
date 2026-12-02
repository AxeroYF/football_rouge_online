# YFFM1 replay assets

The player meshes and motion clips in this directory and the model adaptation in model.js come from soccerviewer, revision 9758421cbca91d50c5c7e31a0b460e060e88854b. See the accompanying [MIT license](LICENSE).

The player model, animations, pitch, and goals in `match/assets/`
(`clips.glb`, `goals.glb`, `pitch.glb`, `tpose_sculpted.glb`,
including the textures embedded in those files) derive from the game assets of
[GameplayFootball](https://github.com/BazkieBumpercar/GameplayFootball) by
Bastiaan Konings Schuiling, as distributed in
[Google Research Football](https://github.com/google-research/football)
(`third_party/gfootball_engine`). Both sources release those assets into the
public domain under the Unlicense; modifications made for soccerviewer
(format conversion to glTF, sculpting of the player model) are covered by
this repository's MIT license.

```
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <https://unlicense.org>
```

The renderer bundles Three.js r180. Its [MIT license](../vendor/LICENSE) accompanies the distribution.
