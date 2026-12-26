"""Pedidos a endereços que as pessoas informam (webhook e agenda): só saem para a internet e nunca prendem o servidor.

O endereço é conferido na hora de conectar, e a conexão vai para o mesmo IP conferido: um nome que muda de resposta entre
a conferência e a conexão não alcança a rede interna.
"""
from __future__ import annotations

import http.client
import ipaddress
import socket
import threading
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager

_current = threading.local()


def is_public_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return not (
        ip.is_private or ip.is_loopback or ip.is_link_local
        or ip.is_multicast or ip.is_reserved or ip.is_unspecified
    )


class _Limit:
    """Passado o prazo, corta a conexão que estiver aberta."""

    def __init__(self) -> None:
        self.lock, self.over, self.sock = threading.Lock(), False, None

    def watch(self, sock: socket.socket) -> None:
        with self.lock:
            self._drop()
            if self.over:
                raise TimeoutError("prazo esgotado")
            self.sock = sock.dup()  # outra ponta da mesma conexão: serve também durante e depois do TLS

    def cut(self) -> None:
        with self.lock:
            self.over = True
            self._drop(cut=True)

    def _drop(self, cut: bool = False) -> None:
        sock, self.sock = self.sock, None
        if sock:
            try:
                if cut:
                    sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass  # já tinha caído
            sock.close()


@contextmanager
def time_limit(seconds: float) -> Iterator[None]:
    """Prazo para tudo o que for pedido aqui dentro, com redirecionamentos e leitura. O `timeout` do urllib vale só por
    leitura: uma resposta em gotas não acabaria nunca."""
    limit = _Limit()
    timer = threading.Timer(seconds, limit.cut)
    timer.daemon = True
    _current.limit = limit
    timer.start()
    try:
        yield
        if limit.over:  # a conexão cortada parece uma resposta que acabou
            raise TimeoutError("prazo esgotado")
    finally:
        timer.cancel()
        _current.limit = None
        with limit.lock:
            limit._drop()


def _dial(host: str, port: int, timeout: float) -> socket.socket:
    found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not found or not all(is_public_ip(ipaddress.ip_address(info[4][0])) for info in found):
        raise OSError("o endereço aponta para uma rede interna")
    error: OSError = OSError("sem resposta")
    for family, kind, proto, _, address in found:
        sock = socket.socket(family, kind, proto)
        try:
            sock.settimeout(timeout)
            limit = getattr(_current, "limit", None)
            if limit:
                limit.watch(sock)
            sock.connect(address)
            return sock
        except OSError as exc:
            sock.close()
            error = exc
    raise error


class _Http(http.client.HTTPConnection):
    def connect(self) -> None:
        self.sock = _dial(self.host, self.port, self.timeout)


class _Https(http.client.HTTPSConnection):
    def connect(self) -> None:
        self.sock = self._context.wrap_socket(_dial(self.host, self.port, self.timeout), server_hostname=self.host)


class _HttpHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_Http, req)


class _HttpsHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_Https, req)


class _Stay(urllib.request.HTTPRedirectHandler):
    """Não segue redirecionamento: um endereço público poderia mandar para um interno."""

    def redirect_request(self, *args, **kwargs):
        return None


def opener() -> urllib.request.OpenerDirector:
    """Sem proxy: por ele, quem escolheria o IP de destino seria o proxy."""
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), _HttpHandler, _HttpsHandler, _Stay)
