#!/bin/sh
# deploy/demo.sh: a CoForms demo on a server of your own (docs/demo.md). It
# starts, updates, resets, backs up and removes the Compose project
# `coforms-demo` and touches nothing else. Every command can run again.
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
settings=$here/demo.env
project=coforms-demo

usage() {
  cat <<'TEXT'
deploy/demo.sh <command>

  up [options]      start the demo, or change its settings
      --url <https address>    the address that people open
      --port <port>            the port on 127.0.0.1 for the proxy (8080)
      --network <name>         also join the Docker network of a proxy in a container
      --reset <when>           start again every day, as 'daily 04:00 UTC', or 'off'
      --empty                  begin with an administrator and no example data
      --name <organization>    the name that pages, emails and prints show
      --time-zone <zone>       the zone of emails and prints, as Europe/Oslo
      --image <name>           use this image and build none
  update            build the image of this checkout, back up, and start it
  status            the address, the state, the memory and the disk
  reset --yes       start the demo organization again from nothing
  backup <file>     write everything the demo holds to a file
  restore <file> --yes   put a backup in the place of what the demo holds
  down              stop and keep the data
  down --volumes --yes   stop and delete the data, the key and the settings
TEXT
}

fail() {
  echo "demo.sh: $*" >&2
  exit 1
}

say() { echo "$*" >&2; }

# The settings file is the only source: a variable of the shell would win over it.
for name in $(env | sed -n 's/^\(COFORMS_[A-Z_]*\)=.*/\1/p'); do unset "$name"; done
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES

setting() {
  [ -f "$settings" ] || return 0
  sed -n "s/^$1=\"\(.*\)\"\$/\1/p" "$settings"
}

keep() {
  case $2 in *[\"\$\\\`]*) fail "a setting cannot hold a quote, a dollar sign or a backslash: $2" ;; esac
  (
    umask 077
    { grep -v "^$1=" "$settings" 2>/dev/null || true; echo "$1=\"$2\""; } >"$settings.new"
  )
  mv "$settings.new" "$settings"
}

compose() {
  if [ -n "$(setting COFORMS_PROXY_NETWORK)" ]; then
    set -- -f "$here/compose.demo.proxy.yaml" "$@"
  fi
  docker compose --project-name "$project" --env-file "$settings" -f "$here/compose.demo.yaml" "$@"
}

needs_docker() {
  command -v docker >/dev/null || fail 'Docker is not installed'
  docker info >/dev/null 2>&1 || fail 'Docker does not answer; is it running, and may this user use it?'
  docker compose version >/dev/null 2>&1 || fail 'Docker Compose 2 is missing (docker compose version)'
  # Two checkouts would fight over one project.
  owner=$(docker ps -a --filter "label=com.docker.compose.project=$project" \
    --format '{{.Label "com.docker.compose.project.working_dir"}}' | sort -u | grep -vxF "$here" || true)
  [ -z "$owner" ] || fail "the demo that runs belongs to another checkout; use $owner/demo.sh"
}

needs_settings() {
  [ -f "$settings" ] || fail 'there is no demo here yet; run deploy/demo.sh up'
}

running() { [ -n "$(compose ps --quiet server 2>/dev/null)" ]; }

port_in_use() {
  docker ps --format '{{.Ports}}' | grep -q ":$1->" && return 0
  command -v ss >/dev/null && ss -Hltn "sport = :$1" | grep -q .
}

build() {
  if [ -n "$(setting COFORMS_DEMO_OWN_IMAGE)" ]; then return 0; fi
  say 'building the image from this checkout'
  docker build -q -f "$here/Dockerfile" -t "$(setting COFORMS_SERVER_IMAGE)" "$here/.." >/dev/null ||
    fail 'the image did not build; run the same without -q to see why: docker build -f deploy/Dockerfile .'
}

start() {
  compose up --detach --wait --wait-timeout 180 --remove-orphans >&2 || {
    compose logs --tail 30 setup server >&2
    fail 'the demo did not start; the last log lines are above'
  }
}

address() { setting COFORMS_PUBLIC_URL; }

up() {
  url='' port='' network='' reset='' empty='' image='' name='' zone=''
  while [ $# -gt 0 ]; do
    case $1 in
      --url | --port | --network | --reset | --image | --name | --time-zone)
        [ $# -gt 1 ] || fail "$1 needs a value"
        case $1 in
          --url) url=${2%/} ;;
          --port) port=$2 ;;
          --network) network=$2 ;;
          --reset) reset=$2 ;;
          --image) image=$2 ;;
          --name) name=$2 ;;
          --time-zone) zone=$2 ;;
        esac
        shift 2
        ;;
      --empty) empty=--empty && shift ;;
      *) fail "unknown option: $1" ;;
    esac
  done
  needs_docker

  # Check every value before one of them is kept.
  case ${url:-$(address)} in
    https://?* | http://localhost | http://localhost:* | http://127.0.0.1:*) ;;
    '') [ -n "$url" ] || url=http://localhost:${port:-8080} ;;
    *) fail "--url is https://<name>, because the key goes over it: $url" ;;
  esac
  case $port in '' | *[!0-9]*) [ -z "$port" ] || fail "--port is a number: $port" ;; esac
  case $reset in
    '' | off) ;;
    'daily '[0-2][0-9]:[0-5][0-9]' UTC') ;;
    *) fail "--reset is 'daily 04:00 UTC' or 'off': $reset" ;;
  esac
  [ -z "$network" ] || docker network inspect "$network" >/dev/null 2>&1 ||
    fail "there is no Docker network $network; docker network ls lists them"
  # The port of a demo that runs is its own, and in use by it.
  wanted=${port:-$(setting COFORMS_HTTP_PORT)}
  wanted=${wanted:-8080}
  if [ ! -f "$settings" ] || ! running || [ "$wanted" != "$(setting COFORMS_HTTP_PORT)" ]; then
    ! port_in_use "$wanted" || fail "port $wanted is in use; choose one with --port"
  fi

  new=''
  if [ ! -f "$settings" ]; then
    new=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
    [ ${#new} -eq 48 ] || fail 'no random key came from /dev/urandom'
    keep COFORMS_DEMO_KEY "$new"
    keep COFORMS_HTTP_PORT "${port:-8080}"
    keep COFORMS_SERVER_IMAGE coforms:demo
    # Without the university, its name and its time zone go too.
    if [ -n "$empty" ]; then
      keep COFORMS_DEMO_PREPARE --empty
      keep COFORMS_ORGANIZATION ''
      keep COFORMS_TIME_ZONE UTC
    fi
  fi
  [ -z "$url" ] || keep COFORMS_PUBLIC_URL "$url"
  [ -z "$port" ] || keep COFORMS_HTTP_PORT "$port"
  [ -z "$network" ] || keep COFORMS_PROXY_NETWORK "$network"
  [ -z "$name" ] || keep COFORMS_ORGANIZATION "$name"
  [ -z "$zone" ] || keep COFORMS_TIME_ZONE "$zone"
  [ -z "$reset" ] || keep COFORMS_DEMO_RESET "$([ "$reset" = off ] || echo "$reset")"
  if [ -n "$image" ]; then
    keep COFORMS_SERVER_IMAGE "$image"
    keep COFORMS_DEMO_OWN_IMAGE yes
  fi

  docker image inspect "$(setting COFORMS_SERVER_IMAGE)" >/dev/null 2>&1 || build
  start
  say "the demo runs; the proxy sends $(address) to 127.0.0.1:$(setting COFORMS_HTTP_PORT)"
  if [ -n "$new" ]; then
    say 'the link for a first visit, shown once (the key stays in deploy/demo.env):'
    echo "$(address)/?key=$new"
  fi
}

backup() {
  [ $# -eq 1 ] || fail 'backup needs a file'
  (
    umask 077
    compose run --rm --no-deps -T --entrypoint sh setup -c \
      'node dist/cli/main.js admin backup --out /tmp/backup.json >&2 && cat /tmp/backup.json' >"$1.new"
  ) || { rm -f "$1.new"; fail 'the backup failed; no file was written'; }
  mv "$1.new" "$1"
}

confirmed() {
  for word; do [ "$word" = --yes ] && return 0; done
  fail "this deletes what the demo holds now; add --yes"
}

command=${1:-help}
[ $# -eq 0 ] || shift
case $command in
  up) up "$@" ;;
  update)
    needs_docker && needs_settings
    before=$here/demo-backup.json
    if running; then
      backup "$before"
      say "backup of the old version: $before"
    fi
    build
    start
    say "updated: $(compose exec -T server node dist/cli/main.js version)"
    ;;
  status)
    needs_docker && needs_settings
    echo "address: $(address) (port $(setting COFORMS_HTTP_PORT) on 127.0.0.1; the key is in deploy/demo.env)"
    schedule=$(setting COFORMS_DEMO_RESET)
    echo "reset:   ${schedule:-never; changes are kept}"
    compose ps --format 'table {{.Service}}\t{{.Status}}'
    names=$(compose ps --quiet)
    [ -n "$names" ] || exit 1
    # shellcheck disable=SC2086 # one word for each container
    docker stats --no-stream --format 'table {{.Name}}\t{{.MemUsage}}' $names
    compose exec -T postgres du -sh /var/lib/postgresql/data
    ;;
  reset)
    needs_docker && needs_settings && confirmed "$@"
    compose exec -T worker node dist/cli/main.js demo reset --yes
    ;;
  backup) needs_docker && needs_settings && backup "$@" ;;
  restore)
    needs_docker && needs_settings && confirmed "$@"
    [ -f "${1:-}" ] || fail 'restore needs a file'
    compose run --rm --no-deps -T setup demo restore /dev/stdin --yes <"$1"
    ;;
  down)
    needs_docker && needs_settings
    if [ "${1:-}" = --volumes ]; then
      confirmed "$@"
      compose down --volumes --remove-orphans
      rm -f "$settings"
    else
      [ $# -eq 0 ] || fail "unknown option: $1"
      compose down --remove-orphans
      say 'stopped; the data stays, and deploy/demo.sh up starts it again'
    fi
    ;;
  help | --help | -h) usage ;;
  *) usage >&2 && exit 1 ;;
esac
