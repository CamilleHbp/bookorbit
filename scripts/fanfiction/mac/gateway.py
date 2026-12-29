"""Outbound TLS allowlist for the otherwise isolated browser network."""
import ipaddress
import select
import socket
import socketserver


class Gateway(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(8)
        line = self.rfile.readline(512).split()
        if len(line) != 3 or line[0] != b'CONNECT':
            return
        host, _, port = line[1].decode('ascii').partition(':')
        if port != '443' or host not in ('www.scribblehub.com', 'scribblehub.com',
                                         'challenges.cloudflare.com', 'cdn.scribblehub.com'):
            self.wfile.write(b'HTTP/1.1 403 Forbidden\r\n\r\n')
            return
        for _ in range(64):
            if self.rfile.readline(4096) == b'\r\n':
                break
        else:
            return
        ip = socket.gethostbyname(host)
        if not ipaddress.ip_address(ip).is_global:
            return
        with socket.create_connection((ip, 443), 10) as upstream:
            self.wfile.write(b'HTTP/1.1 200 Connection established\r\n\r\n')
            while True:
                ready = select.select([self.connection, upstream], [], [], 45)[0]
                if not ready:
                    return
                for source in ready:
                    chunk = source.recv(65536)
                    if not chunk:
                        return
                    (upstream if source is self.connection else self.connection).sendall(chunk)


if __name__ == '__main__':
    with socketserver.ThreadingTCPServer(('', 8181), Gateway) as server:
        server.serve_forever()
