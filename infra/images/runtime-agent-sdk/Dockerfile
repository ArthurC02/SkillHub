ARG CLAUDE_AGENT_SDK_VERSION=0.3.233

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS node

ARG CLAUDE_AGENT_SDK_VERSION

WORKDIR /opt/skillhub
# Fails the build if package.json's pin disagrees with ARG
# CLAUDE_AGENT_SDK_VERSION, rather than silently installing whichever npm ci
# picks up.
COPY package.json package-lock.json /opt/skillhub/
RUN node -e "const v=require('./package.json').dependencies['@anthropic-ai/claude-agent-sdk']; \
    if (v !== process.env.CLAUDE_AGENT_SDK_VERSION) { \
      console.error('package.json pins '+v+' but ARG CLAUDE_AGENT_SDK_VERSION='+process.env.CLAUDE_AGENT_SDK_VERSION); \
      process.exit(1); \
    } console.log('package.json matches ARG CLAUDE_AGENT_SDK_VERSION:', v);"
RUN npm ci --omit=dev --no-audit --no-fund

FROM python:3.14-alpine@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193

ARG CLAUDE_AGENT_SDK_VERSION

ARG IMAGE_VERSION=2026.08-31

# Non-root from the image on up: the provider also passes --user, but an image
# whose only account is root is one bad flag away from running as root.
RUN addgroup -g 65532 sandbox \
    && adduser -D -H -u 65532 -G sandbox -s /sbin/nologin sandbox

# unzip is intentionally absent: run.mjs unpacks packages itself with node:zlib
# so the same parser (and its path-traversal refusals) runs on every platform
# this image's workload must also run on.
RUN apk add --no-cache --upgrade 'busybox>=1.38.0-r13' 'busybox-binsh>=1.38.0-r13' 'ssl_client>=1.38.0-r13' 'sqlite-libs>=3.54.1-r1' \
    && apk add --no-cache bash coreutils diffutils findutils gawk grep gzip sed tar tzdata libstdc++

# The sandbox has no network, so dependencies must be baked in here, limited
# to pure-Python wheels (no compiled extension, no system binary) since a
# native parser is memory-unsafe surface isolation is meant to remove.
COPY constraints.txt /tmp/constraints.txt
RUN pip3 install --no-cache-dir --only-binary=:all: -c /tmp/constraints.txt \
      pandas==3.0.5 \
      numpy==2.4.6 \
      openpyxl==3.1.5 \
      lxml==6.1.1 \
      python-dateutil==2.9.0.post0 \
      python-docx==1.2.0 \
      python-pptx==1.0.2 \
      pypdf==7.2.0 \
      pdfplumber==0.11.10 \
      pycountry==26.2.16 \
      chardet==7.6.0 \
      defusedxml==0.7.1 \
      ftfy==6.3.1 \
      confusable-homoglyphs==3.3.1 \
      pytz==2026.3.post1 \
      phonenumbers==9.0.37 \
      python-stdnum==2.2 \
    && pip3 uninstall -y pip \
    && rm -rf /usr/local/lib/python3.14/ensurepip /root/.cache /tmp/constraints.txt

# npm and corepack stay behind in the node stage: a package manager inside a
# sandbox that runs untrusted code is a liability.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /opt/skillhub /opt/skillhub
COPY run.mjs /opt/skillhub/run.mjs

# Recorded so a Run's own report can state what it ran under without asking the
# registry.
ENV SKILLHUB_RUNTIME=claude_agent_sdk \
    SKILLHUB_RUNTIME_VERSION=${CLAUDE_AGENT_SDK_VERSION} \
    NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    # The rootfs is read-only at run time, so every .pyc write would fail and be
    # retried on the next import. The bytecode baked in at build time is still
    # used; this only stops the pointless attempts.
    PYTHONDONTWRITEBYTECODE=1

LABEL org.opencontainers.image.version="${IMAGE_VERSION}" \
      org.opencontainers.image.title="skillhub-runtime-agent-sdk" \
      org.opencontainers.image.source="https://github.com/ArthurC02/skillhub"

# /work and /out are mounted by the provider as per-run tmpfs, owned by this
# uid. Nothing here writes outside them: the rootfs is read-only at run time.
USER 65532:65532
WORKDIR /work
ENTRYPOINT ["node", "/opt/skillhub/run.mjs"]
