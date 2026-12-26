set -e
# Imite le serveur : Caddy partagé « stack-caddy-1 » sur le réseau edge, et noms résolus sur place.
id ops >/dev/null 2>&1 || useradd -r ops
mkdir -p /opt/stack/infra/caddy; [ -s /opt/stack/infra/caddy/Caddyfile ] || printf '{\n\tlocal_certs\n}\nautre.essai.test {\n\trespond "autre site"\n}\n' > /opt/stack/infra/caddy/Caddyfile
docker rm -f stack-caddy-1 >/dev/null 2>&1 || true
docker run -d --name stack-caddy-1 --restart unless-stopped --network edge -p 443:443 -v /opt/stack/infra/caddy:/etc/caddy caddy:2.11.7 >/dev/null
command -v dnsmasq >/dev/null || { apt-get update -qq >/dev/null; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq dnsmasq >/dev/null 2>&1 || true; }
IP=$(docker network inspect edge -f '{{(index .IPAM.Config 0).Gateway}}')
R=$(resolvectl dns 2>/dev/null | grep -oE '[0-9]+(\.[0-9]+){3}' | head -1)
printf 'no-resolv\nserver=%s\naddress=/essai.test/%s\nlisten-address=172.17.0.1\nbind-dynamic\nexcept-interface=lo\n' "$R" "$IP" > /etc/dnsmasq.d/essai.conf
systemctl restart dnsmasq
[ -f /etc/docker/daemon.json ] && cat /etc/docker/daemon.json || echo '{}' > /etc/docker/daemon.json
python3 - <<'P'
import json
p='/etc/docker/daemon.json'; d=json.load(open(p)); d['dns']=['172.17.0.1']; json.dump(d,open(p,'w'))
P
systemctl restart docker; sleep 6
docker run --rm --network edge caddy:2.11.7 sh -c 'nslookup api.essai.test | tail -3; wget -q -O- --no-check-certificate https://autre.essai.test'
