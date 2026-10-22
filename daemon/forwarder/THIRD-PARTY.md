# Third-party software in lk-forward (3510fm)

The node's forwarder (`daemon/forwarder/`, card 6.73) is built from LiveKit's
Go library and Pion — Aras' yes in 3510fr (Q389) — and the modules those two
bring with them. The list is every module linked into the program
(`go list -deps`), with its licence as its own licence file names it. No
copyleft licence among them. The licence texts lie in each module's source at
the version named (Go module cache, `go mod download`).

| Module | Version | Licence |
| --- | --- | --- |
| buf.build/gen/go/bufbuild/protovalidate/protocolbuffers/go | v1.36.11-20260415201107-50325440f8f2.1 | Apache-2.0 |
| buf.build/go/protovalidate | v1.2.0 | Apache-2.0 |
| buf.build/go/protoyaml | v0.7.0 | Apache-2.0 |
| cel.dev/expr | v0.25.2 | Apache-2.0 |
| github.com/antlr4-go/antlr/v4 | v4.13.1 | BSD-3-Clause |
| github.com/benbjohnson/clock | v1.3.5 | MIT |
| github.com/beorn7/perks | v1.0.1 | MIT |
| github.com/bep/debounce | v1.2.1 | MIT |
| github.com/cespare/xxhash/v2 | v2.3.0 | MIT |
| github.com/dennwc/iters | v1.2.2 | MIT |
| github.com/frostbyte73/core | v0.1.1 | MIT |
| github.com/fsnotify/fsnotify | v1.10.1 | BSD-3-Clause |
| github.com/gammazero/deque | v1.2.1 | MIT |
| github.com/golang-jwt/jwt/v5 | v5.3.1 | MIT |
| github.com/go-logr/logr | v1.4.4 | Apache-2.0 |
| github.com/go-logr/stdr | v1.2.2 | Apache-2.0 |
| github.com/google/cel-go | v0.29.0 | Apache-2.0 |
| github.com/google/uuid | v1.6.0 | BSD-3-Clause |
| github.com/gorilla/websocket | v1.5.4-0.20250319132907-e064f32e3674 | BSD-2-Clause |
| github.com/jxskiss/base62 | v1.1.0 | MIT |
| github.com/klauspost/compress | v1.19.2 | Apache-2.0 |
| github.com/klauspost/cpuid/v2 | v2.3.0 | MIT |
| github.com/lithammer/shortuuid/v4 | v4.2.0 | MIT |
| github.com/livekit/mediatransportutil | v0.0.0-20260821083140-f234b534b095 | Apache-2.0 |
| github.com/livekit/protocol | v1.51.1-0.20260910121219-271d9cde3897 | Apache-2.0 |
| github.com/livekit/psrpc | v0.7.6 | Apache-2.0 |
| github.com/livekit/server-sdk-go/v2 | v2.19.0 | Apache-2.0 |
| github.com/munnerz/goautoneg | v0.0.0-20191010083416-a7dc8b61c822 | BSD-3-Clause |
| github.com/nats-io/nats.go | v1.52.0 | Apache-2.0 |
| github.com/nats-io/nkeys | v0.4.16 | Apache-2.0 |
| github.com/nats-io/nuid | v1.0.1 | Apache-2.0 |
| github.com/petermattis/goid | v0.0.0-20260725062400-500c67a39b75 | Apache-2.0 |
| github.com/pion/datachannel | v1.6.3 | MIT |
| github.com/pion/dtls/v3 | v3.1.15 | MIT |
| github.com/pion/ice/v4 | v4.4.8 | MIT |
| github.com/pion/interceptor | v0.1.49 | MIT |
| github.com/pion/logging | v0.2.4 | MIT |
| github.com/pion/mdns/v2 | v2.2.2 | MIT |
| github.com/pion/randutil | v0.1.0 | MIT |
| github.com/pion/rtcp | v1.2.20 | MIT |
| github.com/pion/rtp | v1.10.6 | MIT |
| github.com/pion/sctp | v1.12.0 | MIT |
| github.com/pion/sdp/v3 | v3.0.20 | MIT |
| github.com/pion/srtp/v3 | v3.1.3 | MIT |
| github.com/pion/stun/v4 | v4.0.1 | MIT |
| github.com/pion/transport/v5 | v5.1.1 | MIT |
| github.com/pion/turn/v5 | v5.1.2 | MIT |
| github.com/pion/webrtc/v4 | v4.2.25 | MIT |
| github.com/prometheus/client_golang | v1.24.1 | Apache-2.0 |
| github.com/prometheus/client_model | v0.6.2 | Apache-2.0 |
| github.com/prometheus/common | v0.70.1 | Apache-2.0 |
| github.com/prometheus/procfs | v0.21.1 | Apache-2.0 |
| github.com/puzpuzpuz/xsync/v4 | v4.5.0 | Apache-2.0 |
| github.com/redis/go-redis/v9 | v9.22.0 | BSD-2-Clause |
| github.com/twitchtv/twirp | v8.1.3+incompatible | Apache-2.0 |
| github.com/wlynxg/anet | v0.0.5 | BSD-3-Clause |
| github.com/zeebo/xxh3 | v1.1.0 | BSD-2-Clause |
| golang.org/x/crypto | v0.57.0 | BSD-3-Clause |
| golang.org/x/exp | v0.0.0-20260603202125-055de637280b | BSD-3-Clause |
| golang.org/x/net | v0.59.0 | BSD-3-Clause |
| golang.org/x/sync | v0.23.0 | BSD-3-Clause |
| golang.org/x/sys | v0.48.0 | BSD-3-Clause |
| golang.org/x/text | v0.42.0 | BSD-3-Clause |
| golang.org/x/time | v0.15.0 | BSD-3-Clause |
| google.golang.org/genproto/googleapis/api | v0.0.0-20260803160001-6ac0973c030d | Apache-2.0 |
| google.golang.org/genproto/googleapis/rpc | v0.0.0-20260803160001-6ac0973c030d | Apache-2.0 |
| google.golang.org/grpc | v1.83.2 | Apache-2.0 |
| google.golang.org/protobuf | v1.36.12 | BSD-3-Clause |
| go.opentelemetry.io/otel | v1.45.0 | Apache-2.0 |
| gopkg.in/yaml.v3 | v3.0.1 | Apache-2.0 |
| go.uber.org/atomic | v1.12.0 | MIT |
| go.uber.org/multierr | v1.11.0 | MIT |
| go.uber.org/zap/exp | v0.3.0 | MIT |
| go.uber.org/zap | v1.28.0 | MIT |
| go.yaml.in/yaml/v3 | v3.0.5 | Apache-2.0 |

## NOTICE files (Apache-2.0 §4d), as the modules ship them

### github.com/livekit/mediatransportutil

```
Copyright 2023 LiveKit, Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

   http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### github.com/livekit/protocol

```
Copyright 2023 LiveKit, Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

   http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### github.com/livekit/psrpc

```
Copyright 2023 LiveKit, Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

Portions of internal and protoc-gen-psrpc originated from Twirp (https://github.com/twitchtv/twirp/).
Copyright 2018 Twitch Interactive, Inc. under Apache-2.0 License.
```

### github.com/livekit/server-sdk-go/v2

```
Copyright 2023 LiveKit, Inc.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

   http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### github.com/prometheus/client_golang

```
Prometheus instrumentation library for Go applications
Copyright 2012-2015 The Prometheus Authors

This product includes software developed at
SoundCloud Ltd. (http://soundcloud.com/).


The following components are included in this product:

perks - a fork of https://github.com/bmizerany/perks
https://github.com/beorn7/perks
Copyright 2013-2015 Blake Mizerany, Björn Rabenstein
See https://github.com/beorn7/perks/blob/master/README.md for license details.

Go support for Protocol Buffers - Google's data interchange format
http://github.com/golang/protobuf/
Copyright 2010 The Go Authors
See source code for license details.
```

### github.com/prometheus/client_model

```
Data model artifacts for Prometheus.
Copyright 2012-2015 The Prometheus Authors

This product includes software developed at
SoundCloud Ltd. (http://soundcloud.com/).
```

### github.com/prometheus/common

```
Common libraries shared by Prometheus Go components.
Copyright 2015 The Prometheus Authors

This product includes software developed at
SoundCloud Ltd. (http://soundcloud.com/).
```

### github.com/prometheus/procfs

```
procfs provides functions to retrieve system, kernel and process
metrics from the pseudo-filesystem proc.

Copyright 2014-2015 The Prometheus Authors

This product includes software developed at
SoundCloud Ltd. (http://soundcloud.com/).
```

### github.com/twitchtv/twirp

```
Twirp
Copyright 2018 Twitch Interactive, Inc.  All Rights Reserved. 
```

### google.golang.org/grpc

```
Copyright 2014 gRPC authors.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### gopkg.in/yaml.v3

```
Copyright 2011-2016 Canonical Ltd.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

### go.yaml.in/yaml/v3

```
Copyright 2011-2016 Canonical Ltd.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```
