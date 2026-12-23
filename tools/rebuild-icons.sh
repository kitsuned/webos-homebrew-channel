#!/usr/bin/env sh

# Note: we use inkscape instead of imagemagick due to some weird artifacts
# around text when rendering splashscreen...

set -e

ASSET_DIR=assets
if [ "${1:-}" = preview ]; then
    ASSET_DIR=assets-preview
    mkdir -p "$ASSET_DIR"
    COLOR=$(node -p "require('./frontend/preview.json').iconColor")
    for IMAGE in icon splash; do
        sed "s/#cf0652/$COLOR/g" "assets/$IMAGE.svg" > "$ASSET_DIR/$IMAGE.svg"
    done
fi

for SIZE in 80 130 160; do
    inkscape "$ASSET_DIR/icon.svg" --export-type=png --export-filename="$ASSET_DIR/icon${SIZE}.png" -w ${SIZE} -h ${SIZE}
done

inkscape "$ASSET_DIR/splash.svg" --export-type=png --export-filename="$ASSET_DIR/splash.png"
