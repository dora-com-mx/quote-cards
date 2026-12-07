# Distribution license review

The standalone sources, declarations, contracts, documentation and synthetic example ship under the enclosed MIT license. Their selected source blobs and changes are listed in extraction.json. The root and packaged licenses are identical. No fonts, logos, application assets or third-party runtime libraries are included.

The lockfile contains esbuild and its platform executables (MIT), plus TypeScript and Playwright Core (Apache-2.0), used only for build validation, test bundling, type checks and Chromium input tests. The inventory includes optional platform entries even when not installed on this machine. The release module and stylesheet are byte copies of the audited source: no tool runtime, helper, compiler, notice-bearing template or dependency is bundled in either distribution. Tool licenses stay with the development tools; neither artifact redistributes them. Review this conclusion again if any shipped bytes or dependencies change.
