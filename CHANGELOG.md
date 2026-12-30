# Changelog

## [0.1.10](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/v0.1.9...v0.1.10) (2026-12-30)


### Bug Fixes

* refuse Google and Azure name patterns that can take unlimited time ([#47](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/47)) ([e1553ea](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/e1553eab5b276e1fee32b9b7bc0b24012404d591f4ff0440f14479167987469d))


### Documentation

* show the black and white logo in the README ([#45](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/45)) ([8394e64](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/8394e64a405998e29e5a6fcf13f9996cdb8b8a6fc661fc43807e7ce60f52179a))

## [0.1.9](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/v0.1.8...v0.1.9) (2026-12-24)


### Bug Fixes

* **azure:** read the abbreviations page from a committed copy, as its source repository is gone ([#36](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/36)) ([2f0afec](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/2f0afec99e0baa5d069beff677de8be2db47f0b25e357327b934f68515fc66c9))
* **data:** refuse adjacent periods in S3 bucket names, and keep vendor wording apart from ours ([#40](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/40)) ([cc1fa10](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/cc1fa10394e5aac79f53562566e5e38c9f3ed3393f337b30b3804db4fe0c1927))


### Documentation

* **security:** add safe harbour for good-faith research ([#39](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/39)) ([05947e2](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/05947e25310a166c4ce58fc59c2e0b77a9070e2fde02c376c3bf7cdf037b6ae1))


### Build & Dependencies

* **deps-dev:** bump lefthook from 2.3.1 to 2.3.3 in the npm-minor-patch group across 1 directory ([#38](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/38)) ([601207c](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/601207cd57141b7c1cf66a001348f0c12e24045bca1569ef177199b5d2b04975))

## [0.1.8](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/v0.1.7...v0.1.8) (2026-12-15)


### Build & Dependencies

* **release:** tag releases vX.Y.Z, as the other ArkWarden repositories do ([#31](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/31)) ([e256611](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/e2566115bdaa82f5dc4e3e99f949d57b3bc02d2c112b27717f8a3892301319ba))

## [0.1.7](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.6...nomenclature-v0.1.7) (2026-12-13)


### Bug Fixes

* reject Google names ending in a hyphen, Azure consecutive hyphens and KMS aliases without alias/ ([#23](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/23)) ([1768a2d](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/1768a2db7d9c371711f22a0b72f9830bf4e4c735c7a7bd5a5c68449606dbc36f))
* reject Google names that do not start with a letter or alphanumeric where Google says so ([#25](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/25)) ([0f049fa](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/0f049fa2561bed549fe778638c69635155e8f4fdbd4df569f3edbc5e25a91396))
* reject hyphen-edged Google names, list unused Azure rows and lock the Terraform providers by hash ([#26](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/26)) ([b9060ae](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/b9060aefa2ea5ba8f535c7a9cafa25d53a6e3640247a80f861910194c872fbf3))


### Documentation

* **security:** add the emergency-release flow and the severity-keyed fix targets ([#28](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/28)) ([83e8210](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/83e82104729f7b0f9d1470f6884f2cef05e77f34f484c4c93e55a589054dc07f))


### Build & Dependencies

* **deps-dev:** bump @biomejs/biome from 2.6.9 to 2.6.10 in the npm-minor-patch group ([#29](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/29)) ([13fdae5](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/13fdae5f27ce5fe41585e6e31517c9430f06b9dd22c551e745f7953d88056313))

## [0.1.6](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.5...nomenclature-v0.1.6) (2026-12-08)


### Bug Fixes

* keep the sentence break where vendor rule text has a line break ([#21](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/21)) ([976879c](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/976879c1b1eb42c5379229bac539a8381c3f99d9acdeb22077a19c3301dedc85))


### Documentation

* add a trade marks section to the README ([#19](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/19)) ([8c566f0](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/8c566f00fdae7b0881ad8e9d5717c23b3f700d975ea65f8888181dc0bbad3a16))

## [0.1.5](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.4...nomenclature-v0.1.5) (2026-12-06)


### Bug Fixes

* keep patterns from backtracking, answer unknown for empty rules and name AWS types by their own argument ([#17](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/17)) ([dfc8269](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/dfc8269dcfee43b66a691c910e0be639bec4db05f95d509d87e6e5c757451d98))

## [0.1.4](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.3...nomenclature-v0.1.4) (2026-12-06)


### Features

* **aws:** take naming rules from the target shape of a create-call member, adding 138 types ([#15](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/15)) ([6a9b68d](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/6a9b68d71bb42bb7337e135985f178a17a9488fb08e37ccccd76a69dead7b17c))

## [0.1.3](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.2...nomenclature-v0.1.3) (2026-12-06)


### Features

* **aws:** add naming rules for 31 more types from AWS API model documentation ([#12](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/12)) ([98511ff](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/98511fff0cba16150db8403d89c962223bcd763470113eef6048bb6fe7b6c8db))
* **check:** reject names that start or end with a reserved prefix or suffix ([#11](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/11)) ([c1334cb](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/c1334cb0a0c8378ecac38c7bd6ebf2451abc1f5c4ded5933862010dce722859e))

## [0.1.2](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.1...nomenclature-v0.1.2) (2026-12-06)


### Features

* **aws:** add AWS's naming rules from its API models for every aws resource type ([#9](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/9)) ([65418ef](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/65418ef1b1fabc14b68e354fce4c841e4b8a6b50d8c523da9604643611f9bfb1))

## [0.1.1](https://github.com/arkwarden-io/arkwarden-nomenclature/compare/nomenclature-v0.1.0...nomenclature-v0.1.1) (2026-12-05)


### Features

* **google:** add Google's naming rules and blueprint abbreviations for every google resource type ([#8](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/8)) ([a26fd0b](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/a26fd0b60b51583dda3fb15eb61ec7d4050555db331ae4e75381676dcc7742ea))


### Build & Dependencies

* **deps:** bump Biome to 2.6.9 and refresh the pinned actions ([#5](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/5)) ([6f0b9ff](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/6f0b9fffc5b94db1b4dfe942979240b3c104eeaacead335f95fc4b7f403ce081))

## 0.1.0 (2026-12-05)


### Features

* **azure:** add Microsoft's naming rules and abbreviations for every azurerm resource type ([#1](https://github.com/arkwarden-io/arkwarden-nomenclature/issues/1)) ([1b937c2](https://github.com/arkwarden-io/arkwarden-nomenclature/commit/1b937c2c29bb36fd7a97fb6c3cedbf101422bfae31cc07a0ac3e272d53148d90))
