FROM grafana/grafana:13.2.7
USER root
RUN /usr/share/grafana/bin/grafana cli --homepath /usr/share/grafana plugins install yesoreyeram-infinity-datasource 3.6.0
USER grafana
