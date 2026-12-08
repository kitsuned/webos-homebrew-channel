#!/bin/sh
set -eu

firmware=$(realpath "${1:?Usage: build.sh <extracted-firmware-root> <output-directory>}")
output=$(realpath -m "${2:?Output directory is required}")
fixture=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
host=$(rustc -vV | sed -n 's/^host: //p')
lld=${LD_LLD:-$(rustc --print sysroot)/lib/rustlib/$host/bin/gcc-ld/ld.lld}

mkdir -p "$output/app" "$output/service" "$output/ipk"
cp "$fixture/appinfo.json" "$output/app/"
cp "$fixture/../app/icon.png" "$output/app/"
cp "$fixture/services.json" "$output/service/"

for component in app service; do
    name=com.kitsuned.rolegennative
    if [ "$component" = service ]; then name=$name.service; fi
    clang --target=arm-linux-gnueabi -mfloat-abi=soft -march=armv7-a \
        -fno-pie -no-pie -nostdlib -fuse-ld="$lld" --sysroot="$firmware" \
        -Wl,-dynamic-linker,/lib/ld-linux.so.3 -Wl,--allow-shlib-undefined \
        -L"$firmware/lib" -L"$firmware/usr/lib" -DPROBE_NAME=\""$name"\" \
        "$fixture/start.S" "$fixture/probe.c" \
        -l:libc.so.6 -l:libglib-2.0.so.0 -l:libluna-service2.so.3 \
        -o "$output/$component/probe"
done

ares-package "$output/app" "$output/service" -o "$output/ipk"
