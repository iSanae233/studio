# Microsandbox v0.8.5 and guest firmware

The Windows and macOS distributions include an unmodified upstream archive named
`runtime.tar.gz`. Microsandbox is a separate executable under Apache-2.0.
libkrun contains Apache-2.0 and BSD-3-Clause code. The libkrunfw wrapper is
LGPL-2.1-only. Its Linux guest kernel and patches are GPL-2.0-only. See the
accompanying licenses and third-party notice. These components retain their
own terms, including the right to modify the library and reverse engineer
the linked program to debug those modifications.

Download **microsandbox-v0.8.5-sources.tar** from the same
[Studio release](https://github.com/sandclave/studio/releases) as the installer
or update. Keep it available alongside any redistributed copies. It contains
the following upstream source archives, their checksums and this guide.

- Microsandbox v0.8.5 (051eb600cca8c47147264ee5cb90a490ec14b395)
- libkrun 39d0e41dfead1cecda876799d7a2c4c8fc9cf55a
- libkrunfw f0493b6f1873ed6031bc0bb87568db0095a6d3b6, including kernel configuration, patches, wrapper generator and build scripts
- Linux 6.12.118 from kernel.org

## Rebuilding and replacing the firmware

Extract the source tar and check its contents with `sha256sum -c SHA256SUMS`.
Extract the Microsandbox archive, then unpack the libkrunfw archive under
`vendor/libkrunfw` with its top directory stripped. Copy `linux-6.12.118.tar.gz`
into `vendor/libkrunfw/tarballs/`. The libkrun checkout corresponds to the git
revision in Cargo.lock. See Microsandbox's `.github/workflows/release.yml`
and its platform workflows for the build environment and commands.

In the libkrunfw directory on Linux ARM64 run `make` for the shared ARM64
kernel. On Linux x86-64 run `make OS=Windows kernel.c` for Windows x64.
Transfer the resulting kernel.c to the corresponding libkrunfw directory on
the target. For macOS follow the macOS branch of Microsandbox's
`scripts/ci/build-libkrunfw.sh`. For Windows use libkrunfw's
`scripts/build-windows.ps1 -SkipKernelBundle` as in `release-windows.yml`.

To use a compatible modified library, extract the supplied runtime archive
in a directory you control, replace the library beside msb and run that
copy directly. Set MSB_LIBKRUNFW_PATH to the absolute path of the replacement
if needed. Sandclave also accepts a custom runner via
`runtime.sandbox.microsandbox`. Custom runners manage their own images.
Studio checks the integrity of its own private copy on each launch.
