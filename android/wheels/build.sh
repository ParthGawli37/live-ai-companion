#!/usr/bin/env bash
# Builds the few Python packages that are not plain Python for Android, because PyPI has no Android
# files for them. Needs: ANDROID_HOME with an NDK, Rust, cmake, ninja, uv and Python 3.13.
# The versions follow uv.lock. The results go to android/wheels/, which the app's build reads.
#   ./build.sh arm64-v8a        for phones
#   ./build.sh x86_64           for the simulator
set -euo pipefail
abi=${1:-arm64-v8a}
api=29
python=3.13.16-0
here=$(cd "$(dirname "$0")" && pwd)
work=${TALKVERSE_WORK:-/tmp/talkverse-wheels}
ndk=$(ls -d "$ANDROID_HOME"/ndk/* | sort -V | tail -1)
tools=$ndk/toolchains/llvm/prebuilt/linux-x86_64/bin
maven=${MAVEN:-https://repo1.maven.org/maven2}
case $abi in
  arm64-v8a) triple=aarch64-linux-android ;;
  x86_64) triple=x86_64-linux-android ;;
  *) echo "Unknown kind of phone: $abi"; exit 1 ;;
esac
into=$work/$abi
root=$into/root
mkdir -p "$work/get" "$root"

get() { # name address sha256
  local file=$work/get/$1.${2##*.}
  [ -f "$file" ] || curl -fsSL --max-time 300 -o "$file" "$2"
  echo "$3  $file" | sha256sum -c --quiet
}
locked() { # the address and checksum of a source package, from uv.lock
  python3 - "$here/../../uv.lock" "$1" <<'P'
import sys, tomllib
for p in tomllib.load(open(sys.argv[1], "rb"))["package"]:
    if p["name"] == sys.argv[2]:
        print(p["sdist"]["url"], p["sdist"]["hash"].removeprefix("sha256:"))
P
}
unpack() { # name: into its own folder for this kind of phone
  rm -rf "${into:?}/$1" && mkdir -p "$into/$1"
  tar xf "$work/get/$1".*gz -C "$into/$1" --strip 1
}

if [ ! -d "$into/python" ]; then
  curl -fsSL -o "$into/python.zip" "$maven/com/chaquo/python/target/$python/target-$python-$abi.zip"
  mkdir -p "$into/python" && unzip -qo "$into/python.zip" -d "$into/python"
fi
# On Android these are part of the C library.
mkdir -p "$root/lib" "$root/include"
for name in rt pthread; do [ -f "$root/lib/lib$name.a" ] || "$tools/llvm-ar" rc "$root/lib/lib$name.a"; done
# The phone has zlib. Pillow only looks for it in the folders it is told about.
cp "$tools/../sysroot/usr/include/"{zlib,zconf}.h "$root/include/"
cp "$tools/../sysroot/usr/lib/$triple/$api/libz.so" "$root/lib/"
# What the Rust side wants to know about the Python it is built for.
mkdir -p "$into/about"
cat > "$into/about/_sysconfigdata__android_$triple.py" <<P
build_time_vars = {
    "ABIFLAGS": "", "EXT_SUFFIX": ".cpython-313-$triple.so", "LDVERSION": "3.13",
    "MULTIARCH": "$triple", "Py_ENABLE_SHARED": 1, "Py_GIL_DISABLED": 0,
    "SIZEOF_VOID_P": 8, "SOABI": "cpython-313-$triple", "VERSION": "3.13",
}
P
[ -d "$work/env" ] || uv venv -q -p 3.13 "$work/env"
uv pip install -q -p "$work/env" "setuptools>=80" wheel "cython>=3.2,<4" maturin pybind11 pkgconfig setuptools_scm

export CC="$tools/$triple$api-clang" CXX="$tools/$triple$api-clang++"
export AR=$tools/llvm-ar RANLIB=$tools/llvm-ranlib STRIP=$tools/llvm-strip
export CFLAGS="-fPIC -O2 -I$into/python/include/python3.13 -I$root/include"
export CXXFLAGS=$CFLAGS
export LDFLAGS="-L$root/lib -L$into/python/jniLibs/$abi -Wl,-z,max-page-size=16384 -Wl,--no-undefined -Wl,-s -Wl,--no-as-needed -lpython3.13 -lm"
export LDSHARED="$CC -shared" LDCXXSHARED="$CXX -shared"
export _PYTHON_HOST_PLATFORM=android-$api-${abi//-/_}
export SETUPTOOLS_EXT_SUFFIX=.cpython-313-$triple.so
export PKG_CONFIG_LIBDIR=$root/lib/pkgconfig PKG_CONFIG_PATH=
plain=android_${api}_${abi//-/_}

c_library() { # folder, then options
  local name=$1; shift
  cmake -S "$into/$name" -B "$into/$name/made" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" -DANDROID_ABI="$abi" \
    -DANDROID_PLATFORM=android-$api -DCMAKE_INSTALL_PREFIX="$root" -DCMAKE_FIND_ROOT_PATH="$root" \
    -DBUILD_SHARED_LIBS=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON "$@" > "$into/$name.log" 2>&1
  cmake --build "$into/$name/made" --target install >> "$into/$name.log" 2>&1
}
wheel() { # folder, then options for its setup.py
  local name=$1; shift
  (cd "$into/$name" && "$work/env/bin/python" setup.py "$@" \
    bdist_wheel --plat-name "$plain" -d "$here" > "$into/$name.log" 2>&1) \
    || { tail -40 "$into/$name.log"; return 1; }
}

one() {
  case $1 in
    pydantic-core)
      get pydantic-core $(locked pydantic-core); unpack pydantic-core
      rustup target add $triple > /dev/null 2>&1
      local up=${triple^^}; up=${up//-/_}
      cd "$into/pydantic-core"
      env "CARGO_TARGET_${up}_LINKER=$CC" \
        "CARGO_TARGET_${up}_RUSTFLAGS=-C link-arg=-Wl,-z,max-page-size=16384 -C link-arg=-Wl,-s -C link-arg=-L$into/python/jniLibs/$abi -C link-arg=-lpython3.13" \
        PYO3_CROSS_LIB_DIR="$into/about" PYO3_CROSS_PYTHON_VERSION=3.13 ANDROID_API_LEVEL=$api \
        "$work/env/bin/maturin" build --release --target $triple -i python3.13 -o "$here" \
        > "$into/pydantic-core.log" 2>&1 || { tail -40 "$into/pydantic-core.log"; return 1; } ;;
    pillow)
      get jpeg https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/3.1.2/libjpeg-turbo-3.1.2.tar.gz "$jpeg_sum"
      unpack jpeg; c_library jpeg -DENABLE_SHARED=OFF -DWITH_TURBOJPEG=OFF -DWITH_TOOLS=OFF -DWITH_TESTS=OFF
      get pillow $(locked pillow); unpack pillow
      wheel pillow build_clib build_ext --disable-platform-guessing ;;
    lxml)
      get xml2 https://github.com/GNOME/libxml2/archive/refs/tags/v2.14.6.tar.gz "$xml2_sum"
      unpack xml2; c_library xml2 -DLIBXML2_WITH_PYTHON=OFF -DLIBXML2_WITH_TESTS=OFF -DLIBXML2_WITH_PROGRAMS=OFF -DLIBXML2_WITH_ICONV=OFF -DLIBXML2_WITH_LZMA=OFF -DLIBXML2_WITH_ZLIB=OFF -DLIBXML2_WITH_HTTP=OFF
      get xslt https://github.com/GNOME/libxslt/archive/refs/tags/v1.1.43.tar.gz "$xslt_sum"
      unpack xslt; c_library xslt -DLIBXSLT_WITH_PYTHON=OFF -DLIBXSLT_WITH_TESTS=OFF -DLIBXSLT_WITH_PROGRAMS=OFF -DLIBXSLT_WITH_CRYPTO=OFF -DLibXml2_DIR="$root/lib/cmake/libxml2-2.14.6"
      get lxml $(locked lxml); unpack lxml
      CFLAGS="$CFLAGS -I$root/include/libxml2 -DLIBXML_STATIC -DLIBXSLT_STATIC -DLIBEXSLT_STATIC" wheel lxml ;;
    uharfbuzz)
      get uharfbuzz $(locked uharfbuzz); unpack uharfbuzz
      # Android has no C++ library of its own for apps, so it goes inside.
      LDFLAGS="$LDFLAGS -static-libstdc++" wheel uharfbuzz ;;
  esac
  echo "Made $1 for $abi"
}
jpeg_sum=8f0012234b464ce50890c490f18194f913a7b1f4e6a03d6644179fa0f867d0cf xml2_sum=546ab74561c040df210c88dbd3c652bf509d826954ab2002c8973f1fa8d10130 xslt_sum=e491bb8f11bd43c5da323c66f696b6e7b59d767c446053a7cbd8e805256bd9cb
# The rest is plain Python and comes ready-made. Having it here too means the app's build asks nobody.
"$work/env/bin/python" -m pip --version > /dev/null 2>&1 || uv pip install -q -p "$work/env" pip
grep -vE '^(lxml|pillow|pydantic-core|uharfbuzz)==' "$here/../phone/requirements.txt" > "$work/plain.txt"
"$work/env/bin/python" -m pip download -q --no-deps --only-binary :all: --platform any -d "$here" -r "$work/plain.txt"
if [ $# -gt 1 ]; then one "$2"; else for name in pydantic-core pillow lxml uharfbuzz; do one $name; done; fi
