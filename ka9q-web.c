//
// Web interface for ka9q-radio
//
// Uses Onion Web Framework (https://github.com/davidmoreno/onion)
//
// John Melton G0ORX (N6LYT)
//
// Beware this is a very early test version
//
// Copyright 2023-2024, John Melton, G0ORX
//

#define _GNU_SOURCE 1

#include <onion/log.h>
#include <onion/onion.h>
#include <onion/dict.h>
#include <onion/sessions.h>
#include <onion/websocket.h>
#include <string.h>
#include <errno.h>
#include <getopt.h>
#include <pthread.h>
#include <unistd.h>
#include <ctype.h>
#include <sysexits.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <time.h>
#include <math.h>
#include <stdio.h>
//#include <stdlib.h>
#include <bsd/stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>

#include "misc.h"
#include "multicast.h"
#include "status.h"
#include "radio.h"
#include "config.h"

const char *webserver_version = "2.68";

// no handlers in /usr/local/include??
onion_handler *onion_handler_export_local_new(const char *localpath);

int Ctl_fd,Input_fd,Status_fd;
pthread_mutex_t ctl_mutex;
pthread_t ctrl_task;
pthread_t audio_task;
pthread_mutex_t output_dest_socket_mutex;
pthread_cond_t output_dest_socket_cond;

struct session {
  bool spectrum_active;
  bool audio_active;
  onion_websocket *ws;
  pthread_mutex_t ws_mutex;
  int fd;                       // HB9VQQ: socket of ws, see ws_send()
  bool dead;                    // given up, waiting for onion to close it
  uint8_t *rest;                // rest of a message that did not fit into the socket buffer
  size_t rest_len;
  time_t last_sent;             // the socket last took data
  uint32_t ssrc;
  pthread_t poll_task;
  pthread_t spectrum_task;
  bool spectrum_thread_started; // HB9VQQ: set once spectrum_task exists (join only then)
  pthread_mutex_t spectrum_mutex;
  uint32_t center_frequency;
  uint32_t frequency;           // tuned frequency, in Hz
  uint32_t bin_width;
  float tc;
  int bins;
  char description[128];
  char client[128];
  struct session *next;
  struct session *previous;
  bool once;
  float if_power;
  float noise_density_audio;
  int zoom_index;
  char requested_preset[32];
  time_t start;                 // connect time, for /users
  time_t last_activity;         // HB9VQQ: last command of the user, for the idle timeout
  bool idle_warned;             // HB9VQQ: the page shows "Still listening?"
  bool idle_closed;             // HB9VQQ: idle close frame already sent
  float bins_min_db;
  float bins_max_db;
  float bins_autorange_gain;
  float bins_autorange_offset;
  /* uint32_t last_poll_tag; */
};

#define START_SESSION_ID 1000

int init_connections(const char *multicast_group);
extern int init_control(struct session *sp);
extern void control_set_frequency(struct session *sp,char *str);
extern void control_set_mode(struct session *sp,char *str);
void control_set_filter_edges(struct session *sp,char const *str);
int init_demod(struct channel *channel);
void control_get_powers(struct session *sp,float frequency,int bins,float bin_bw);
void stop_spectrum_stream(struct session *sp);
int extract_powers(float *power,int npower,uint64_t *time,double *freq,double *bin_bw,int32_t const ssrc,uint8_t const * const buffer,int length,struct session *sp);
void control_poll(struct session *sp);
void *spectrum_thread(void *arg);
void *ctrl_thread(void *arg);

struct frontend Frontend;
struct sockaddr Metadata_source_socket;       // Source of metadata
struct sockaddr Metadata_dest_socket;         // Dest of metadata (typically multicast)

static int const DEFAULT_IP_TOS = 48;
static int const DEFAULT_MCAST_TTL = 1;

uint64_t Metadata_packets;
struct channel Channel;
uint64_t Block_drops;
int Mcast_ttl = DEFAULT_MCAST_TTL;
int IP_tos = DEFAULT_IP_TOS;
const char *App_path;
int64_t Timeout = BILLION;
uint16_t rtp_seq=0;
int verbose = 0;
int bin_precision_bytes = 4;    // number of bytes/bin over the websocket connection
/* static int error_count = 0; */
/* static int ok_count = 0; */

#define MAX_BINS 1620

onion_connection_status websocket_cb(void *data, onion_websocket * ws,
                                               ssize_t data_ready_len);

onion_connection_status audio_source(void *data, onion_request * req,
                                          onion_response * res);
onion_connection_status stream_audio(void *data, onion_request * req,
                                          onion_response * res);
static void *audio_thread(void *arg);
onion_connection_status home(void *data, onion_request * req,
                                          onion_response * res);
onion_connection_status users(void *data, onion_request * req,
                                          onion_response * res);
onion_connection_status status(void *data, onion_request * req,
                                          onion_response * res);
onion_connection_status version(void *data, onion_request * req,
                                          onion_response * res);
onion_connection_status qrz(void *data, onion_request * req,
                                          onion_response * res);

pthread_mutex_t session_mutex;
static int nsessions=0;
static struct session *sessions=NULL;

char const *description_override=0;
bool run_with_realtime = false;
// HB9VQQ: close a session after this many seconds without a command of the user (tune, mode, zoom, filter,
// audio, or "K:" for any other click or key on the page): forgotten browser tabs, unattended recorders.
// The page asks "Still listening?" IDLE_WARNING seconds before. -t <minutes>, 0 = never.
static int idle_timeout = 60 * 60;
#define IDLE_WARNING 300
// HB9VQQ: onion keeps one thread per open websocket. With its default of 8 threads the 9th connection got no
// answer at all, not even radio.html. The threads above MAX_SESSIONS stay free for the pages.
#define MAX_SESSIONS 24
#define MAX_THREADS (MAX_SESSIONS + 8)
#define STALL_TIMEOUT 15        // seconds until a client that takes no data is disconnected
#define IDLE_CLOSE_CODE "\x0f\xa0"   // WebSocket close code 4000, the client shows a notice and does not reconnect

void add_session(struct session *sp) {
  pthread_mutex_lock(&session_mutex);
  if(sessions==NULL) {
    sessions=sp;
  } else {
    sessions->previous=sp;
    sp->next=sessions;
    sessions=sp;
  }
  nsessions++;
  pthread_mutex_unlock(&session_mutex);
//fprintf(stderr,"%s: ssrc=%d first=%p ws=%p nsessions=%d\n",__FUNCTION__,sp->ssrc,sessions,sp->ws,nsessions);
}

void delete_session(struct session *sp) {
//fprintf(stderr,"%s: sp=%p src=%d ws=%p\n",__FUNCTION__,sp,sp->ssrc,sp->ws);
  if(sp->next!=NULL) {
    sp->next->previous=sp->previous;
  }
  if(sp->previous!=NULL) {
    sp->previous->next=sp->next;
  }
  if(sessions==sp) {
    sessions=sp->next;
  }
  nsessions--;
  free(sp->rest);
//fprintf(stderr,"%s: sp=%p ssrc=%d first=%p ws=%p nsessions=%d\n",__FUNCTION__,sp,sp->ssrc,sessions,sp->ws,nsessions);
  free(sp);
  pthread_mutex_unlock(&session_mutex);
}

// Note that this locks the session_mutex *if* it finds a session
static struct session *find_session_from_websocket(onion_websocket *ws) {
  pthread_mutex_lock(&session_mutex);
//fprintf(stderr,"%s: first=%p ws=%p\n",__FUNCTION__,sessions,ws);
  struct session *sp=sessions;
  while(sp!=NULL) {
    if(sp->ws==ws) {
      break;
    }
    sp=sp->next;
  }
//fprintf(stderr,"%s: ws=%p sp=%p\n",__FUNCTION__,ws,sp);
  if (sp == NULL) {
    pthread_mutex_unlock(&session_mutex);
  }
  return sp;
}

// Note that this locks the session_mutex *if* it finds a session
static struct session *find_session_from_ssrc(int ssrc) {
  pthread_mutex_lock(&session_mutex);
//fprintf(stderr,"%s: first=%p ssrc=%d\n",__FUNCTION__,sessions,ssrc);
  struct session *sp=sessions;
  while(sp!=NULL) {
    if(sp->ssrc==ssrc) {
      break;
    }
    sp=sp->next;
  }
//fprintf(stderr,"%s: ssrc=%d sp=%p\n",__FUNCTION__,ssrc,sp);
  if (sp == NULL) {
    pthread_mutex_unlock(&session_mutex);
  }
  return sp;
}

// HB9VQQ: the socket of a request. onion has no call for it, so look for the one with the client's address.
static int request_fd(onion_request *req) {
  socklen_t client_len = 0;
  struct sockaddr_storage *client = onion_request_get_sockadd_storage(req,&client_len);
  for (int fd = 3; client && fd < 1024; fd++) {
    struct sockaddr_storage peer;
    socklen_t len = sizeof(peer);
    if (getpeername(fd,(struct sockaddr *)&peer,&len) == 0 && len <= sizeof(peer) && memcmp(&peer,client,len) == 0)
      return fd;
  }
  return -1;
}

// HB9VQQ: send a message to a client without ever waiting for it. onion_websocket_write() blocks when the socket
// buffer is full, and because session_mutex is held, one client that had stopped reading (laptop asleep, lost
// mobile connection) silenced all others. What does not fit is dropped, a message that was sent in part is
// finished first.
// The caller holds ws_mutex.
static void ws_send_locked(struct session *sp, onion_websocket_opcode opcode, void const *data, size_t len) {
  ssize_t sent = 0;
  if (!sp->dead && sp->rest_len > 0) {
    sent = send(sp->fd,sp->rest,sp->rest_len,MSG_DONTWAIT | MSG_NOSIGNAL);
    if (sent > 0) {
      sp->last_sent = time(NULL);
      sp->rest_len -= sent;
      memmove(sp->rest,sp->rest + sent,sp->rest_len);
    }
  }
  if (!sp->dead && sp->rest_len == 0) {
    uint8_t head[10] = { 0x80 | opcode };       // whole message in one frame, not masked
    int head_len = 2;
    if (len < 126)
      head[1] = len;
    else {
      int const n = len < 65536 ? 2 : 8;
      head[1] = n == 2 ? 126 : 127;
      for (int i = 0; i < n; i++)
        head[2 + i] = (uint64_t)len >> 8 * (n - 1 - i);
      head_len += n;
    }
    struct iovec iov[2] = { { head, head_len }, { (void *)data, len } };
    struct msghdr msg = { .msg_iov = iov, .msg_iovlen = 2 };
    size_t const total = head_len + len;
    sent = sendmsg(sp->fd,&msg,MSG_DONTWAIT | MSG_NOSIGNAL);
    if (sent > 0) {
      sp->last_sent = time(NULL);
      if (sent < total) {
        uint8_t *frame = malloc(total);
        if (frame == NULL) {
          sp->dead = true;
        } else {
          memcpy(frame,head,head_len);
          memcpy(frame + head_len,data,len);
          sp->rest_len = total - sent;
          memmove(frame,frame + sent,sp->rest_len);
          free(sp->rest);
          sp->rest = frame;
        }
      }
    }
  }
  bool const failed = sent < 0 && errno != EAGAIN && errno != EWOULDBLOCK && errno != EINTR;
  if (!sp->dead && (failed || time(NULL) - sp->last_sent >= STALL_TIMEOUT)) {
    fprintf(stderr,"%s: SSRC=%u %s %s, closing\n",__FUNCTION__,sp->ssrc,sp->client,failed ? strerror(errno) : "takes no data");
    sp->dead = true;
  }
  if (sp->dead)
    shutdown(sp->fd,SHUT_RDWR);                 // the thread of this websocket notices it and cleans up
}

static void ws_send(struct session *sp, onion_websocket_opcode opcode, void const *data, size_t len) {
  pthread_mutex_lock(&sp->ws_mutex);
  ws_send_locked(sp,opcode,data,len);
  pthread_mutex_unlock(&sp->ws_mutex);
}

void websocket_closed(struct session *sp) {
  if (verbose)
    fprintf(stderr,"%s(): SSRC=%d audio_active=%d spectrum_active=%d\n",__FUNCTION__,sp->ssrc,sp->audio_active,sp->spectrum_active);

  pthread_mutex_lock(&sp->ws_mutex);
  control_set_frequency(sp,"0");
  sp->audio_active=false;
  if(sp->spectrum_active) {
    sp->spectrum_active=false;
    // HB9VQQ: a client that closed before sending "S:" has no thread -> joining it was undefined.
    // Join before the stop, so the thread can't tune the channel again afterwards. The stop is
    // needed without a thread too: init_control() has already created the channel.
    if (sp->spectrum_thread_started)
      pthread_join(sp->spectrum_task,NULL);
    stop_spectrum_stream(sp);
  }
  pthread_mutex_unlock(&sp->ws_mutex);
}

static void check_frequency(struct session *sp) {
  // check frequency is within zoomed span
  // if not the center on the frequency
  int32_t min_f=sp->center_frequency-((sp->bin_width*sp->bins)/2);
  int32_t max_f=sp->center_frequency+((sp->bin_width*sp->bins)/2);
  if(sp->frequency<min_f || sp->frequency>max_f) {
    sp->center_frequency=sp->frequency;
    min_f=sp->center_frequency-((sp->bin_width*sp->bins)/2);
    max_f=sp->center_frequency+((sp->bin_width*sp->bins)/2);
  }
  if (min_f < 0) {
    sp->center_frequency = (sp->bin_width * sp->bins) / 2;
  } else if (max_f > (Frontend.samprate / 2)) {
    sp->center_frequency = (Frontend.samprate / 2) - (sp->bin_width * sp->bins) / 2;
  }
}

struct zoom_table_t {
  int bin_width;
  int bin_count;
};

const struct zoom_table_t zoom_table[] = {
  {40000, 1620},
  {20000, 1620},
  {16000, 1620},
  {8000, 1620},
  {4000, 1620},
  {2000, 1620},
  {1000, 1620},
  {800, 1620},
  {400, 1620},
  {200, 1620},
  {120, 1620},
  {80, 1620},
  {40, 1620},
  {40, 1200},
  {40, 800},
  {40, 600},
  {40, 400},
  {40, 300},
  {40, 200},
  {40, 150},
  {40, 100},
  {40, 75},
  {40, 50},
};

static void zoom_to(struct session *sp, int level) {
  const int table_size = sizeof(zoom_table) / sizeof(zoom_table[0]);
  sp->zoom_index = level;
  if (sp->zoom_index >= table_size)
    sp->zoom_index = table_size-1;

  if (sp->zoom_index < 0)
    sp->zoom_index = 0;

  if ((Frontend.samprate <= 64800000) && (sp->zoom_index <= 0))
    sp->zoom_index = 1;
  sp->bin_width = zoom_table[sp->zoom_index].bin_width;
  sp->bins = zoom_table[sp->zoom_index].bin_count;
}

static void zoom(struct session *sp, int shift) {
  zoom_to(sp,sp->zoom_index+shift);
}

onion_connection_status websocket_cb(void *data, onion_websocket * ws,
                                               ssize_t data_ready_len) {
  struct session *sp=find_session_from_websocket(ws);
  if(sp==NULL) {
    ONION_ERROR("Error did not find session for: ws=%p", ws);
    return OCS_NEED_MORE_DATA;
  }

  if ((int) data_ready_len < 0) {
    // The browser is closing the connection
    websocket_closed(sp);
    delete_session(sp);                         // Note that this releases the lock
    return OCS_CLOSE_CONNECTION;
  }

  char tmp[MAX_BINS];
  // HB9VQQ: >= (was >): a read of exactly sizeof(tmp) bytes made tmp[len]=0 write past the buffer
  if (data_ready_len >= sizeof(tmp))
    data_ready_len = sizeof(tmp) - 1;

  //fprintf(stderr,"websocket_cb: ws=%p len=%ld\n",ws,data_ready_len);

  int len = onion_websocket_read(ws, tmp, data_ready_len);
  if (len <= 0) {
    // client has gone away - need to cleanup
    ONION_ERROR("Error reading data: %d: %s (%d) ws=%p", errno, strerror(errno),
                data_ready_len,ws);
    websocket_closed(sp);
    delete_session(sp);                         // Note that this releases the lock
    return OCS_CLOSE_CONNECTION;
  }
  tmp[len] = 0;

  //ONION_INFO("Read from websocket: %d: %s", len, tmp);


  // HB9VQQ: argument of a one-letter command ("F:<kHz>", "M:<preset>"). For a bare "F" or
  // "M" (len 1) &tmp[2] pointed at uninitialised stack bytes, which were parsed and
  // sent on to radiod.
  char *arg = (len >= 2) ? &tmp[2] : "";
  char *token=strtok(tmp,":");
  // HB9VQQ: an empty message or one made only of ':' gives token==NULL -> strlen(NULL) crashed the server
  if(token != NULL && strlen(token)==1) {
    switch(*token) {
      case 'A': case 'a': case 'E': case 'e': case 'F': case 'f': case 'K': case 'M': case 'm': case 'Z': case 'z':
        sp->last_activity = time(NULL); // HB9VQQ: user activity, see idle_timeout
        if (sp->idle_warned) {
          sp->idle_warned = false;
          ws_send(sp,OWS_TEXT,"IDLE:0",6);      // takes the question away
        }
        break;
    }
    switch(*token) {
      case 'S':
      case 's':
        char *temp=malloc(16);
        sprintf(temp,"S:%d",sp->ssrc);
        ws_send(sp,OWS_TEXT,temp,strlen(temp));
        free(temp);
        // client is ready - start spectrum thread
        // HB9VQQ: only once per session; every further "S:" used to start another thread
        if (sp->spectrum_thread_started)
          break;
        if(pthread_create(&sp->spectrum_task,NULL,spectrum_thread,sp) != 0){
          perror("pthread_create: spectrum_thread");
        } else {
          sp->spectrum_thread_started = true;
          char buff[16];
          snprintf(buff,16,"spec_%u",sp->ssrc+1);
          pthread_setname_np(sp->spectrum_task, buff);
        }
        break;
      case 'A':
      case 'a':
        token=strtok(NULL,":");
        if (token == NULL) break; // HB9VQQ: "A" alone crashed the server (strcmp(NULL))
        if(strcmp(token,"START")==0) {
          sp->audio_active=true;
        } else if(strcmp(&tmp[2],"STOP")==0) {
          sp->audio_active=false;
        }
        break;
      case 'F':
      case 'f': {
        // HB9VQQ: reject NaN, negative and out-of-range values (were cast to uint32 unchecked)
        double fhz = strtod(arg,0) * 1000.0;
        if (!isfinite(fhz) || fhz <= 0 || (Frontend.samprate > 0 && fhz > Frontend.samprate / 2))
          break;
        }
        sp->frequency = strtod(arg,0) * 1000;
        int32_t min_f=sp->center_frequency-((sp->bin_width*sp->bins)/2);
        int32_t max_f=sp->center_frequency+((sp->bin_width*sp->bins)/2);
        if(sp->frequency<min_f || sp->frequency>max_f) {
          sp->center_frequency=sp->frequency;
          min_f=sp->center_frequency-((sp->bin_width*sp->bins)/2);
          max_f=sp->center_frequency+((sp->bin_width*sp->bins)/2);
        }
        if(min_f<0) {
          sp->center_frequency=(sp->bin_width*sp->bins)/2;
        } else if (max_f > (Frontend.samprate / 2)) {
          sp->center_frequency = (Frontend.samprate / 2) - (sp->bin_width * sp->bins) / 2;
        }
        check_frequency(sp);
        control_set_frequency(sp,arg);
        break;
      case 'M':
      case 'm':
        control_set_mode(sp,arg);
        control_poll(sp);
        break;
      case 'E':
      case 'e':
        // HB9VQQ: filter edges "e:<low>:<high>" in Hz; the client always sent this, but nobody listened
        control_set_filter_edges(sp,arg);
        break;
      case 'Z':
      case 'z':
        token=strtok(NULL,":");
        if (token == NULL) break; // HB9VQQ: "Z" alone crashed the server (strcmp(NULL))
        if(strcmp(token,"+")==0) {
          pthread_mutex_lock(&sp->spectrum_mutex);
          zoom(sp,1);
          pthread_mutex_unlock(&sp->spectrum_mutex);
          check_frequency(sp);
        } else if(strcmp(token,"-")==0) {
          pthread_mutex_lock(&sp->spectrum_mutex);
          zoom(sp,-1);
          pthread_mutex_unlock(&sp->spectrum_mutex);
          check_frequency(sp);
        } else if(strcmp(token,"c")==0) {
          sp->center_frequency=sp->frequency;
          token = strtok(NULL,":");
          if (token)
          {
            char *endptr;
            double f = strtod(token,&endptr) * 1000.0;
            // HB9VQQ: ignore NaN / out-of-range centers (were cast to uint32 unchecked)
            if (token != endptr && isfinite(f) && f > 0 && (Frontend.samprate <= 0 || f <= Frontend.samprate / 2)) {
              sp->center_frequency = f;
            }
          }
          //check_frequency(sp);
        } else if(strcmp(token,"SIZE")==0) {
          int table_size = sizeof(zoom_table) / sizeof(zoom_table[0]);
          char response[16];
          snprintf(response, sizeof(response), "ZSIZE:%d", table_size);
          ws_send(sp,OWS_TEXT,response,strlen(response));
        } else {
          char *end_ptr;
          long int zoom_level = strtol(&tmp[2],&end_ptr,10);
          if (&tmp[2] != end_ptr) {
            pthread_mutex_lock(&sp->spectrum_mutex);
            zoom_to(sp,zoom_level);
            pthread_mutex_unlock(&sp->spectrum_mutex);
            check_frequency(sp);
          }
        }
        break;
    }
  }

  pthread_mutex_unlock(&session_mutex);

  return OCS_NEED_MORE_DATA;
}

int main(int argc,char **argv) {
#define xstr(s) str(s)
#define str(s) #s
  char const *port="8081";
  char const *dirname=xstr(RESOURCES_BASE_DIR) "/html";
  char const *mcast="hf.local";
  App_path=argv[0];
  {
    int c;
    while((c = getopt(argc,argv,"d:p:m:hn:vb:rt:")) != -1){
      switch(c) {
        case 'd':
          dirname=optarg;
          break;
        case 'p':
          port=optarg;
          break;
        case 'm':
          mcast=optarg;
          break;
        case 'n':
          description_override=optarg;
          break;
      case 'b':
        bin_precision_bytes = atoi(optarg);
        if ((bin_precision_bytes != 1) && (bin_precision_bytes != 2) && (bin_precision_bytes != 4)){
          bin_precision_bytes = 4;      //default to float
        }
        break;
        case 'v':
          ++verbose;
          break;
        case 'r':
          run_with_realtime = true;
          break;
        case 't':
          idle_timeout = atoi(optarg) * 60;
          if (idle_timeout < 0) idle_timeout = 0;
          break;
        case 'h':
        default:
          fprintf(stderr,"Usage: %s\n",App_path);
          fprintf(stderr,"       %s [-d directory] [-p port] [-m mcast_address] [-n radio description] [-r] [-t idle_minutes (0=off, default 60)]\n",App_path);
          exit(EX_USAGE);
          break;
      }
    }
  }

  fprintf(stderr, "ka9q-web version: v%s\n", webserver_version);
  pthread_mutex_init(&session_mutex,NULL);
  init_connections(mcast);
  onion *o = onion_new(O_THREADED | O_NO_SIGTERM);
  onion_set_max_threads(o, MAX_THREADS);
  onion_url *urls=onion_root_url(o);
  onion_set_port(o, port);
  onion_set_hostname(o, "::");
  onion_handler *pages = onion_handler_export_local_new(dirname);
  onion_handler_add(onion_url_to_handler(urls), pages);
  onion_url_add(urls, "status", status);
  onion_url_add(urls, "users", users);
  onion_url_add(urls, "version.json", version);
  onion_url_add(urls, "qrz.json", qrz);
  onion_url_add(urls, "^$", home);

  onion_listen(o);

  onion_free(o);
  return 0;
}

// effective client of a request (X-Real-IP if set by a proxy)
static const char *request_client(onion_request *req) {
  const char *ip = onion_request_get_header(req, "X-Real-IP");
  return ip ? ip : onion_request_get_client_description(req);
}

// only clients from private networks may see who is connected
static bool is_private_client(const char *ip) {
  if (ip == NULL) return false;
  if (!strncmp(ip, "::ffff:", 7)) ip += 7;      // IPv4-mapped IPv6
  if (!strcmp(ip, "localhost")) return true;
  if (!strncmp(ip, "127.", 4) || !strncmp(ip, "10.", 3) || !strncmp(ip, "192.168.", 8) || !strcmp(ip, "::1"))
    return true;
  if (!strncmp(ip, "172.", 4)) { int b = atoi(ip + 4); return b >= 16 && b <= 31; }
  return false;
}

// copy only harmless characters, so the JSON stays valid
static void json_safe(char *dst, const char *src, size_t n) {
  size_t j = 0;
  for (size_t i = 0; src && src[i] && j + 1 < n; i++)
    if (isalnum((unsigned char)src[i]) || strchr(".:-_", src[i])) dst[j++] = src[i];
  dst[j] = 0;
}

// JSON list of connected users: [{"ip":..,"f":Hz,"m":mode,"t":seconds,"audio":0/1},..]
onion_connection_status users(void *data, onion_request * req,
                                          onion_response * res) {
  if (!is_private_client(request_client(req))) {
    onion_response_set_code(res, 403);
    onion_response_write0(res, "forbidden");
    return OCS_PROCESSED;
  }
  onion_response_set_header(res, "Content-Type", "application/json");
  char text[512], ip[64], mode[32];
  time_t now = time(NULL);
  bool first = true;
  onion_response_write0(res, "[");
  pthread_mutex_lock(&session_mutex);
  for (struct session *sp = sessions; sp != NULL; sp = sp->next) {
    json_safe(ip, sp->client, sizeof(ip));
    json_safe(mode, sp->requested_preset, sizeof(mode));
    snprintf(text, sizeof(text), "%s{\"ip\":\"%s\",\"f\":%u,\"m\":\"%s\",\"t\":%ld,\"audio\":%d}",
             first ? "" : ",", ip, sp->frequency, mode, (long)(now - sp->start), sp->audio_active ? 1 : 0);
    onion_response_write0(res, text);
    first = false;
  }
  pthread_mutex_unlock(&session_mutex);
  onion_response_write0(res, "]\n");
  return OCS_PROCESSED;
}

onion_connection_status status(void *data, onion_request * req,
                                          onion_response * res) {
    char text[1024];
    if (!is_private_client(request_client(req))) {
      onion_response_set_code(res, 403);
      onion_response_write0(res, "forbidden");
      return OCS_PROCESSED;
    }
    onion_response_write0(res,
      "<!DOCTYPE html>"
      "<html>"
        "<head>"
        "  <title>G0ORX Web SDR - Status</title>"
        "  <meta charset=\"UTF-8\" />"
        "  <meta http-equiv=\"refresh\" content=\"30\" />"
        "</head>"
        "<body>"
        "  <h1>G0ORX Web SDR - Status</h1>");
    // HB9VQQ: hold session_mutex while walking the list (as /users does); a client
    // disconnecting during the walk freed the session under our feet
    pthread_mutex_lock(&session_mutex);
    sprintf(text,"<b>Sessions: %d</b>",nsessions);
    onion_response_write0(res, text);

    if(nsessions!=0) {
      onion_response_write0(res, "<table border=1>"
         "<tr>"
         "<th>client</th>"
         "<th>ssrc</th>"
         "<th>frequency range(Hz)</th>"
         "<th>frequency(Hz)</th>"
         "<th>center frequency(Hz)</th>"
         "<th>bins</th>"
         "<th>bin width(Hz)</th>"
         "<th>Audio</th>"
         "</tr>");

      struct session *sp = sessions;
      while(sp!=NULL) {
        int32_t min_f=sp->center_frequency-((sp->bin_width*sp->bins)/2);
        int32_t max_f=sp->center_frequency+((sp->bin_width*sp->bins)/2);
        snprintf(text,sizeof(text),"<tr><td>%s</td><td>%d</td><td>%d to %d</td><td>%d</td><td>%d</td><td>%d</td><td>%d</td><td>%s</td></tr>",sp->client,sp->ssrc,min_f,max_f,sp->frequency,sp->center_frequency,sp->bins,sp->bin_width,sp->audio_active?"Enabled":"Disabled");
        onion_response_write0(res, text);
        sp=sp->next;
      }
      onion_response_write0(res, "</table>");
    }
    pthread_mutex_unlock(&session_mutex);

    onion_response_write0(res,
        "</body>"
        "</html>");
    return OCS_PROCESSED;
}

onion_connection_status version(void *data, onion_request * req,
                                          onion_response * res) {
    char text[1024];
    sprintf(text, "{\"Version\":\"%s\"}", webserver_version);
    onion_response_write0(res, text);
    return OCS_PROCESSED;
}

// HB9VQQ: qrz.json?call=HB9VQQ: passes the callsign to qrz-lookup.py on this host and its answer
// back. 404 if that (optional) service does not run.
#define QRZ_PORT 8097
onion_connection_status qrz(void *data, onion_request * req,
                                          onion_response * res) {
  onion_response_set_header(res, "Content-Type", "application/json");
  onion_response_set_header(res, "Cache-Control", "no-store");
  char const *call = onion_request_get_query(req, "call");
  size_t const len = call ? strlen(call) : 0;
  if (len < 3 || len > 20 || strspn(call, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/") != len) {
    onion_response_set_code(res, 400);
    onion_response_write0(res, "{}");
    return OCS_PROCESSED;
  }
  char text[4096];
  size_t n = 0;
  int const fd = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
  if (fd >= 0) {
    struct sockaddr_in const sin = { .sin_family = AF_INET, .sin_port = htons(QRZ_PORT),
                                     .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
    struct timeval const tv = { .tv_sec = 20 };
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof tv);
    char line[32];
    int const l = snprintf(line, sizeof line, "%s\n", call);
    if (connect(fd, (struct sockaddr const *)&sin, sizeof sin) == 0 && send(fd, line, l, MSG_NOSIGNAL) == l) {
      ssize_t r;
      while (n < sizeof text && (r = recv(fd, text + n, sizeof text - n, 0)) > 0)
        n += r;
    }
    close(fd);
  }
  if (n == 0 || n == sizeof text) {
    onion_response_set_code(res, 404);
    onion_response_write0(res, "{}");
  } else
    onion_response_write(res, text, n);
  return OCS_PROCESSED;
}

onion_connection_status home(void *data, onion_request * req,
                                          onion_response * res) {
  if (nsessions >= MAX_SESSIONS && onion_request_get_header(req, "Upgrade")) {
    fprintf(stderr,"%s: %d sessions, no more accepted\n",__FUNCTION__,nsessions);
    onion_response_set_code(res, 503);
    onion_response_write0(res, "all receivers in use");
    return OCS_PROCESSED;
  }
  onion_websocket *ws = onion_websocket_new(req, res);
  //fprintf(stderr,"%s: ws=%p\n",__FUNCTION__,ws);
  if(ws==NULL) {
    onion_response_write0(res,
      "<!DOCTYPE html>"
      "<html>"
        "<head>"
        "  <title>G0ORX Web SDR</title>"
        "  <meta charset=\"UTF-8\" />"
        "  <meta http-equiv=\"refresh\" content=\"0; URL=radio.html\" />"
        "</head>"
        "<body>"
        "</body>"
        "</html>");
    return OCS_PROCESSED;
  }

  // create session
  int i;
  struct session *sp=calloc(1,sizeof(*sp));
  if(nsessions==0) {
    sp->ssrc=START_SESSION_ID;
  } else {
    for(i=0;i<nsessions;i++) {
      struct session *s=find_session_from_ssrc(START_SESSION_ID+(i*2));
      if(s==NULL) {
        break;
      }
      pthread_mutex_unlock(&session_mutex);
    }
    sp->ssrc=START_SESSION_ID+(i*2);
  }
  sp->ws=ws;
  sp->spectrum_active=true;
  sp->audio_active=false;
  sp->frequency=10000000;
  sp->center_frequency = 16200000;
  sp->bins=MAX_BINS;
  sp->bin_width=20000; // width of a pixel in hz
  sp->next=NULL;
  sp->previous=NULL;
  sp->zoom_index = 1;
  sp->bins_min_db = -120;
  sp->bins_max_db = 0;
  sp->bins_autorange_offset = -130;
  sp->bins_autorange_gain = 0.1;
  strlcpy(sp->requested_preset,"am",sizeof(sp->requested_preset));
  // behind a reverse proxy: take the real client IP from X-Real-IP
  const char *real_ip = onion_request_get_header(req, "X-Real-IP");
  strlcpy(sp->client, real_ip ? real_ip : onion_request_get_client_description(req), sizeof(sp->client));
  sp->start = time(NULL);
  sp->last_activity = sp->start;
  sp->last_sent = sp->start;
  sp->fd = request_fd(req);
  pthread_mutex_init(&sp->ws_mutex,NULL);
  pthread_mutex_init(&sp->spectrum_mutex,NULL);
  add_session(sp);
  init_control(sp);
  //fprintf(stderr,"%s: onion_websocket_set_callback: websocket_cb\n",__FUNCTION__);
  onion_websocket_set_callback(ws, websocket_cb);

  return OCS_WEBSOCKET;
}

static void *audio_thread(void *arg) {
  struct session *sp;
  struct packet *pkt = malloc(sizeof(*pkt));

  //fprintf(stderr,"%s\n",__FUNCTION__);

  {
    pthread_mutex_lock(&output_dest_socket_mutex);
    while(Channel.output.dest_socket.sa_family == 0)
        pthread_cond_wait(&output_dest_socket_cond, &output_dest_socket_mutex);
    Input_fd = listen_mcast(&Channel.output.dest_socket,NULL);
    pthread_mutex_unlock(&output_dest_socket_mutex);
  }

  if(Input_fd==-1) {
    pthread_exit(NULL);
  }

  while(1) {
    struct sockaddr_storage sender;
    socklen_t socksize = sizeof(sender);
    int size = recvfrom(Input_fd,&pkt->content,sizeof(pkt->content),0,(struct sockaddr *)&sender,&socksize);

    if(size == -1){
      if(errno != EINTR){ // Happens routinely, e.g., when window resized
        perror("recvfrom");
        fprintf(stderr,"address=%s\n",formatsock(&Channel.output.dest_socket,false));
        usleep(1000);
      }
      continue;  // Reuse current buffer
    }
    if(size <= RTP_MIN_SIZE)
      continue; // Must be big enough for RTP header and at least some data

    // Convert RTP header to host format
    uint8_t const *dp = ntoh_rtp(&pkt->rtp,pkt->content);
    pkt->data = dp;
    pkt->len = size - (dp - pkt->content);
    if(pkt->rtp.pad){
      pkt->len -= dp[pkt->len-1];
      pkt->rtp.pad = 0;
    }
    if(pkt->len <= 0)
      continue; // Used to be an assert, but would be triggered by bogus packets


    sp=find_session_from_ssrc(pkt->rtp.ssrc);
//fprintf(stderr,"%s: sp=%p ssrc=%d\n",__FUNCTION__,sp,pkt->rtp.ssrc);
    if(sp!=NULL) {
      if(sp->audio_active) {
        //fprintf(stderr,"forward RTP: ws=%p ssrc=%d\n",sp->ws,pkt->rtp.ssrc);
        ws_send(sp,OWS_BINARY,pkt->content,size);
      }
      pthread_mutex_unlock(&session_mutex);
    }  // not found
  }

  //fprintf(stderr,"EXIT %s\n",__FUNCTION__);
  return NULL;
}

int init_connections(const char *multicast_group) {
  char iface[1024]; // Multicast interface

  pthread_mutex_init(&ctl_mutex,NULL);

  resolve_mcast(multicast_group,&Metadata_dest_socket,DEFAULT_STAT_PORT,iface,sizeof(iface),0);
  Status_fd = listen_mcast(&Metadata_dest_socket,iface);
  if(Status_fd == -1){
    fprintf(stderr,"Can't listen to mcast status %s\n",multicast_group);
    return(EX_IOERR);
  }

  Ctl_fd = connect_mcast(&Metadata_dest_socket,iface,Mcast_ttl,IP_tos);
  if(Ctl_fd < 0){
    fprintf(stderr,"connect to mcast control failed: RX\n");
    return(EX_IOERR);
  }

  if(pthread_create(&ctrl_task,NULL,ctrl_thread,NULL) == -1){
    perror("pthread_create: ctrl_thread");
    //free(sp);
  } else {
    char buff[16];
    snprintf(buff,16,"ctrl");
    pthread_setname_np(ctrl_task,buff);
  }

  if(pthread_create(&audio_task,NULL,audio_thread,NULL) == -1){
    perror("pthread_create");
  } else {
    char buff[16];
    snprintf(buff,16,"audio");
    pthread_setname_np(audio_task,buff);
  }
  return(EX_OK);
}

int init_control(struct session *sp) {
  uint32_t sent_tag = 0;

//fprintf(stderr,"%s: Ssrc=%d\n",__FUNCTION__,sp->ssrc);
  // send a frequency to start with
  uint8_t cmdbuffer[PKTSIZE];
  uint8_t *bp = cmdbuffer;
  *bp++ = CMD; // Command

  encode_double(&bp,RADIO_FREQUENCY,10000000);
  encode_int(&bp,OUTPUT_SSRC,sp->ssrc); // Specific SSRC
  sent_tag = arc4random();
  encode_int(&bp,COMMAND_TAG,sent_tag); // Append a command tag
  encode_string(&bp,PRESET,"am",strlen("am"));
  encode_eol(&bp);
  int command_len = bp - cmdbuffer;
  pthread_mutex_lock(&ctl_mutex);
  if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len){
    fprintf(stderr,"command send error: %s\n",strerror(errno));
  }
  pthread_mutex_unlock(&ctl_mutex);

  bp = cmdbuffer;
  *bp++ = CMD; // Command

  encode_double(&bp,RADIO_FREQUENCY,10000000);
  encode_int(&bp,OUTPUT_SSRC,sp->ssrc+1); // Specific SSRC
  sent_tag = arc4random();
  encode_int(&bp,COMMAND_TAG,sent_tag); // Append a command tag
  encode_eol(&bp);
  command_len = bp - cmdbuffer;
  pthread_mutex_lock(&ctl_mutex);
  if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len){
    fprintf(stderr,"command send error: %s\n",strerror(errno));
  }
  pthread_mutex_unlock(&ctl_mutex);

  init_demod(&Channel);

  Frontend.frequency = Frontend.min_IF = Frontend.max_IF = NAN;

  return(EX_OK);
}

void control_set_frequency(struct session *sp,char *str) {
  uint8_t cmdbuffer[PKTSIZE];
  uint8_t *bp = cmdbuffer;
  double f;

  if(strlen(str) > 0){
    *bp++ = CMD; // Command
    f = fabs(strtod(str,0) * 1000.0);    // convert from kHz to Hz
    sp->frequency = f;
    encode_double(&bp,RADIO_FREQUENCY,f);
    encode_int(&bp,OUTPUT_SSRC,sp->ssrc); // Specific SSRC
    encode_int(&bp,COMMAND_TAG,arc4random()); // Append a command tag
    encode_eol(&bp);
    int const command_len = bp - cmdbuffer;
    pthread_mutex_lock(&ctl_mutex);
    if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len){
      fprintf(stderr,"command send error: %s\n",strerror(errno));
    }
    pthread_mutex_unlock(&ctl_mutex);
  }
}

// HB9VQQ: radiod's "sam" and "ame" presets mute the audio below 7 dB SNR and open it again above 8 dB,
// so a fading station stutters. Keep the squelch open in these modes. radiod applies the preset first,
// whatever the order in the packet.
static void encode_squelch(uint8_t **bp,char const *preset) {
  // SNR_SQUELCH follows ENVELOPE in radiod's status.h; older headers still call it UNUSED18
  enum status_type const snr_squelch = ENVELOPE + 1;

  if(strcasecmp(preset,"sam") == 0 || strcasecmp(preset,"ame") == 0){
    encode_byte(bp,snr_squelch,0); // use the PLL SNR instead, which is never negative
    encode_float(bp,SQUELCH_OPEN,-10000); // dB, becomes a power ratio of exactly 0: never closes
    encode_float(bp,SQUELCH_CLOSE,-10000);
    // The same thresholds drive the PLL lock detector, which now stays locked, and a locked loop runs at
    // a tenth of this bandwidth. 100 Hz gives 10 Hz, enough to follow a retune.
    encode_float(bp,PLL_BW,100);
  } else if(strcasecmp(preset,"fm") == 0 || strcasecmp(preset,"nfm") == 0){
    // These presets don't set the thresholds, so put radiod's defaults back after SAM
    encode_float(bp,SQUELCH_OPEN,8);
    encode_float(bp,SQUELCH_CLOSE,7);
  }
}

void control_set_mode(struct session *sp,char *str) {
  uint8_t cmdbuffer[PKTSIZE];
  uint8_t *bp = cmdbuffer;

  if(strlen(str) > 0) {
    *bp++ = CMD; // Command
    encode_string(&bp,PRESET,str,strlen(str));
    encode_squelch(&bp,str);
    encode_int(&bp,OUTPUT_SSRC,sp->ssrc); // Specific SSRC
    encode_int(&bp,COMMAND_TAG,arc4random()); // Append a command tag
    encode_eol(&bp);
    int const command_len = bp - cmdbuffer;
    pthread_mutex_lock(&ctl_mutex);
    strlcpy(sp->requested_preset,str,sizeof(sp->requested_preset));
    if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len){
      fprintf(stderr,"command send error: %s\n",strerror(errno));
    }
    pthread_mutex_unlock(&ctl_mutex);
  }
}

// HB9VQQ: set the passband of the demodulator, "<low>:<high>" in Hz relative to the dial
void control_set_filter_edges(struct session *sp,char const *str) {
  uint8_t cmdbuffer[PKTSIZE];
  uint8_t *bp = cmdbuffer;
  float low, high;

  if (sscanf(str,"%f:%f",&low,&high) != 2 || !isfinite(low) || !isfinite(high))
    return;
  if (low >= high || low < -6000 || high > 6000) // audio is sent at 12 kHz
    return;

  *bp++ = CMD; // Command
  encode_float(&bp,LOW_EDGE,low);
  encode_float(&bp,HIGH_EDGE,high);
  encode_int(&bp,OUTPUT_SSRC,sp->ssrc); // Specific SSRC
  encode_int(&bp,COMMAND_TAG,arc4random()); // Append a command tag
  encode_eol(&bp);
  int const command_len = bp - cmdbuffer;
  pthread_mutex_lock(&ctl_mutex);
  if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len){
    fprintf(stderr,"command send error: %s\n",strerror(errno));
  }
  pthread_mutex_unlock(&ctl_mutex);
}

void stop_spectrum_stream(struct session *sp) {
  uint8_t cmdbuffer[PKTSIZE];
  uint8_t *bp = cmdbuffer;
  *bp++ = CMD; // Command
  encode_int(&bp,OUTPUT_SSRC,sp->ssrc+1);
  uint32_t tag = random();
  encode_int(&bp,COMMAND_TAG,tag);
  encode_int(&bp,DEMOD_TYPE,SPECT_DEMOD);
  encode_double(&bp,RADIO_FREQUENCY,0);
  // HB9VQQ: always with the bin width. If the client closed before the first spectrum request,
  // radiod has none yet, and its setup_narrowband() then loops forever in goodchoice(0): one
  // core at 100 % until radiod is restarted.
  encode_int(&bp,BIN_COUNT,sp->bins);
  encode_float(&bp,NONCOHERENT_BIN_BW,(float)sp->bin_width);
  encode_eol(&bp);
  int const command_len = bp - cmdbuffer;
  for(int i = 0; i < 3; ++i) {
    if (verbose)
      fprintf(stderr,"%s(): Tune 0 Hz with tag 0x%08x to close spec demod thread on SSRC %u\n",__FUNCTION__,tag,sp->ssrc+1);
    pthread_mutex_lock(&ctl_mutex);
    if(send(Ctl_fd,cmdbuffer,command_len,0) != command_len) {
      perror("command send: Spectrum");
    }
    pthread_mutex_unlock(&ctl_mutex);
    usleep(100000);
  }
}

void control_get_powers(struct session *sp,float frequency,int bins,float bin_bw) {
  uint8_t cmdbuffer[PKTSIZE];
  uint8_t *bp = cmdbuffer;
  *bp++ = CMD; // Command
  encode_int(&bp,OUTPUT_SSRC,sp->ssrc+1);
  uint32_t tag = random();
  encode_int(&bp,COMMAND_TAG,tag);
  encode_int(&bp,DEMOD_TYPE,SPECT_DEMOD);
  encode_double(&bp,RADIO_FREQUENCY,frequency);
  encode_int(&bp,BIN_COUNT,bins);
  encode_float(&bp,NONCOHERENT_BIN_BW,bin_bw);
  encode_eol(&bp);
  int const command_len = bp - cmdbuffer;
  pthread_mutex_lock(&ctl_mutex);
  if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len) {
    perror("command send: Spectrum");
  }
  pthread_mutex_unlock(&ctl_mutex);
}

void control_poll(struct session *sp) {
  uint8_t cmdbuffer[128];
  uint8_t *bp = cmdbuffer;
  *bp++ = 1; // Command

  /* sp->last_poll_tag = random(); */
  /* encode_int(&bp,COMMAND_TAG,sp->last_poll_tag); */
  encode_int(&bp,COMMAND_TAG,random());
  encode_int(&bp,OUTPUT_SSRC,sp->ssrc); // poll specific SSRC, or request ssrc list with ssrc = 0
  encode_eol(&bp);
  int const command_len = bp - cmdbuffer;
  pthread_mutex_lock(&ctl_mutex);
  if(send(Ctl_fd, cmdbuffer, command_len, 0) != command_len) {
    perror("command send: Poll");
  }
  pthread_mutex_unlock(&ctl_mutex);
}

int extract_powers(float *power,int npower,uint64_t *time,double *freq,double *bin_bw,int32_t const ssrc,uint8_t const * const buffer,int length,struct session *sp){
#if 0  // use later
  double l_lo1 = 0,l_lo2 = 0;
#endif
  int l_ccount = 0;
  uint8_t const *cp = buffer;
  int l_count=1234567;

//fprintf(stderr,"%s: length=%d\n",__FUNCTION__,length);
  while(cp - buffer < length){
    enum status_type const type = *cp++; // increment cp to length field

    if(type == EOL)
      break; // End of list

    unsigned int optlen = *cp++;
    if(optlen & 0x80){
      // length is >= 128 bytes; fetch actual length from next N bytes, where N is low 7 bits of optlen
      int length_of_length = optlen & 0x7f;
      optlen = 0;
      while(length_of_length > 0){
        optlen <<= 8;
        optlen |= *cp++;
        length_of_length--;
      }
    }
    if(cp - buffer + optlen >= length)
      break; // Invalid length
    switch(type){
    case EOL: // Shouldn't get here
      goto done;
    case GPS_TIME:
      *time = decode_int64(cp,optlen);
      break;
    case OUTPUT_SSRC: // Don't really need this, it's already been checked
      if(decode_int32(cp,optlen) != ssrc)
        return -1; // Not what we want
      break;
    case DEMOD_TYPE:
     {
        const int i = decode_int(cp,optlen);
        if(i != SPECT_DEMOD)
          return -3; // Not what we want
      }
      break;
    case RADIO_FREQUENCY:
      *freq = decode_double(cp,optlen);
      break;
#if 0  // Use this to fine-tweak freq later
    case FIRST_LO_FREQUENCY:
      l_lo1 = decode_double(cp,optlen);
      break;
    case SECOND_LO_FREQUENCY: // ditto
      l_lo2 = decode_double(cp,optlen);
      break;
#endif
    case BIN_DATA:
      l_count = optlen/sizeof(float);
      if(l_count > npower)
        return -2; // Not enough room in caller's array
      // Note these are still in FFT order
      int64_t N = (Frontend.L + Frontend.M - 1);
      if (0 == N)
         break;
      sp->bins_max_db = -9e99;
      sp->bins_min_db = 9e99;
      // Walk the bins with a local pointer: cp is advanced by optlen after the
      // switch, so advancing cp here as well skipped every TLV after BIN_DATA.
      {
        uint8_t const *bp = cp;
        for(int i=0; i < l_count; i++){
          power[i] = decode_float(bp,sizeof(float));
          if (power[i] > sp->bins_max_db)
            sp->bins_max_db = power[i];
          if (power[i] < sp->bins_min_db)
            sp->bins_min_db = power[i];
          bp += sizeof(float);
        }
      }
      sp->bins_min_db = (sp->bins_min_db == 0) ? -120 : 10.0 * log10(sp->bins_min_db);
      sp->bins_max_db = (sp->bins_max_db == 0) ? -120 : 10.0 * log10(sp->bins_max_db);
      break;
    case NONCOHERENT_BIN_BW:
      *bin_bw = decode_float(cp,optlen);
      break;
    case IF_POWER:
      // newell 12/1/2024, 19:09:01
      // I expected decode_radio_status() to handle this and NOISE_DENSITY, but
      // the values never seemed to be live. Maybe they're part of the channel
      // instead? This seems to work for now at least.
      sp->if_power = decode_float(cp,optlen);
      break;
    case BIN_COUNT: // Do we check that this equals the length of the BIN_DATA tlv?
      l_ccount = decode_int(cp,optlen);
      break;
    default:
      break;
    }
    cp += optlen;
  }
 done:

  if (l_count != l_ccount) {
    // not the expected number of bins...not sure why, but avoid crashing for now
    /* if (verbose) { */
    /*   ++error_count; */
    /*   fprintf(stderr,"BIN_COUNT error %d on ssrc %d BIN_DATA had %d bins, but BIN_COUNT was %d, packet length %d bytes tag %08X\n",error_count,ssrc,l_count,l_ccount,length, sp->last_poll_tag); */
    /*   fflush(stderr); */
    /* } */
    return -1;
  }

  if (l_count > MAX_BINS) {
    /* if (verbose) { */
    /*   ++error_count; */
    /*   fprintf(stderr,"BIN_DATA error %d on ssrc %d shows %d bins, BIN_COUNT was %d, but MAX_BINS is %d\n",error_count,ssrc,l_count,l_ccount,MAX_BINS); */
    /*   fflush(stderr); */
    /* } */
    return -1;
  }
  return l_ccount;
}

int extract_noise(float *n0,uint8_t const * const buffer,int length,struct session *sp){
  uint8_t const *cp = buffer;

  while(cp - buffer < length){
    enum status_type const type = *cp++; // increment cp to length field

    if(type == EOL)
      break; // End of list

    unsigned int optlen = *cp++;
    if(optlen & 0x80){
      // length is >= 128 bytes; fetch actual length from next N bytes, where N is low 7 bits of optlen
      int length_of_length = optlen & 0x7f;
      optlen = 0;
      while(length_of_length > 0){
        optlen <<= 8;
        optlen |= *cp++;
        length_of_length--;
      }
    }
    if(cp - buffer + optlen >= length)
      break; // Invalid length
    switch(type){
    case EOL: // Shouldn't get here
      goto done;
    case NOISE_DENSITY:
      *n0 = decode_float(cp,optlen);
      break;
    default:
      break;
    }
    cp += optlen;
  }
  done:

  return 0;
}

int init_demod(struct channel *channel){
  memset(channel,0,sizeof(*channel));
  channel->tune.second_LO = NAN;
  channel->tune.freq = channel->tune.shift = NAN;
  channel->filter.min_IF = channel->filter.max_IF = channel->filter.kaiser_beta = NAN;
  channel->output.headroom = channel->linear.hangtime = channel->linear.recovery_rate = NAN;
  channel->sig.bb_power = channel->sig.snr = channel->sig.foffset = NAN;
  channel->fm.pdeviation = channel->pll.cphase = NAN;
  channel->output.gain = NAN;
  channel->tp1 = channel->tp2 = NAN;
  return 0;
}

void *spectrum_thread(void *arg) {
  struct session *sp = (struct session *)arg;
  //fprintf(stderr,"%s: %d\n",__FUNCTION__,sp->ssrc);
  while(sp->spectrum_active) {
    // HB9VQQ: idle timeout. trylock: websocket_closed() holds ws_mutex while it joins this thread.
    int const idle_warning = idle_timeout / 2 < IDLE_WARNING ? idle_timeout / 2 : IDLE_WARNING;
    if (idle_timeout > 0 && !sp->idle_closed && !sp->idle_warned
        && time(NULL) - sp->last_activity >= idle_timeout - idle_warning && pthread_mutex_trylock(&sp->ws_mutex) == 0) {
      char text[32];
      snprintf(text,sizeof(text),"IDLE:%d",idle_warning);
      sp->idle_warned = true;
      ws_send_locked(sp,OWS_TEXT,text,strlen(text));
      pthread_mutex_unlock(&sp->ws_mutex);
    }
    if (idle_timeout > 0 && !sp->idle_closed && time(NULL) - sp->last_activity >= idle_timeout
        && pthread_mutex_trylock(&sp->ws_mutex) == 0) {
      fprintf(stderr,"%s: SSRC=%u %s idle for %d min, closing\n",__FUNCTION__,sp->ssrc,sp->client,idle_timeout/60);
      sp->audio_active = false;
      // onion answers the browser's close frame with a second one. Chrome then reports code 1006 instead of 4000,
      // and the page reconnected at once. So say it in a message first.
      ws_send_locked(sp,OWS_TEXT,"IDLE:CLOSED",11);
      ws_send_locked(sp,OWS_CONNECTION_CLOSE,IDLE_CLOSE_CODE,2);
      sp->idle_closed = true;
      pthread_mutex_unlock(&sp->ws_mutex);
    }
    pthread_mutex_lock(&sp->spectrum_mutex);
    control_get_powers(sp,(float)sp->center_frequency,sp->bins,(float)sp->bin_width);
    pthread_mutex_unlock(&sp->spectrum_mutex);
    control_poll(sp);
    if(usleep(100000) !=0) {
      perror("spectrum_thread: usleep(100000)");
    }
  }
  //fprintf(stderr,"%s: %d EXIT\n",__FUNCTION__,sp->ssrc);
  return NULL;
}

/* Borrowed from ka9q-radio misc.c, commit
   920b0921e0db3a2ca0cbb4a38707fb62ae02cd63

   Change warning message to clarify ka9q-web needs to be run as root (!) or
   maybe with CAP_SYS_NICE capability? to switch to a realtime priority. Whether
   you want to do that is another question. WD doesn't appear to run it as root
   or with CAP_SYS_NICE, and the warnings weren't emitted before, so now the
   call to realtim() is gated behind a CLI flag.
 */

// Set realtime priority (if possible)
void set_realtime(void){
#ifdef __linux__
  static int minprio = -1; // Save the extra system calls
  static int maxprio = -1;
  if(minprio == -1 || maxprio == -1){
    minprio = sched_get_priority_min(SCHED_FIFO);
    maxprio = sched_get_priority_max(SCHED_FIFO);
  }
  struct sched_param param = {0};
  param.sched_priority = (minprio + maxprio) / 2; // midway?
  if(sched_setscheduler(0,SCHED_FIFO|SCHED_RESET_ON_FORK,&param) == 0)
    return; // Successfully set realtime
  {
    char name[25];
    int err = errno;
    if(pthread_getname_np(pthread_self(),name,sizeof(name)) == 0){
      fprintf(stdout,"%s: sched_setscheduler failed, %s (%d) -- you need to be root or have CAP_SYS_NICE to set realtime priority!\n",name,strerror(err),err);
    }
  }
#endif
  // As backup, decrease our niceness by 10
  int Base_prio = getpriority(PRIO_PROCESS,0);
  errno = 0; // setpriority can return -1
  int prio = setpriority(PRIO_PROCESS,0,Base_prio - 10);
  if(prio != 0){
    int err = errno;
    char name[25];
    memset(name,0,sizeof(name));
    if(pthread_getname_np(pthread_self(),name,sizeof(name)-1) == 0){
      fprintf(stdout,"%s: setpriority failed, %s (%d) -- you need to be root or have CAP_SYS_NICE to set realtime priority!\n",name,strerror(err),err);
    }
  }
}


void *ctrl_thread(void *arg) {
  struct session *sp;
  socklen_t ssize = sizeof(Metadata_source_socket);
  uint8_t buffer[PKTSIZE/sizeof(float)];
  uint8_t output_buffer[PKTSIZE];
  float powers[PKTSIZE / sizeof(float)];
  uint64_t time;
  double r_freq;
  double r_bin_bw;
//fprintf(stderr,"%s\n",__FUNCTION__);

  if (run_with_realtime)
    set_realtime();

  while(1) {
    int rx_length = recvfrom(Status_fd,buffer,sizeof(buffer),0,(struct sockaddr *)&Metadata_source_socket,&ssize);
    if(rx_length > 2 && (enum pkt_type)buffer[0] == STATUS) {
      uint32_t ssrc = get_ssrc(buffer+1,rx_length-1);
      //      fprintf(stderr,"%s: ssrc=%d\n",__FUNCTION__,ssrc);
      if(ssrc%2==1) { // Spectrum data
        if((sp=find_session_from_ssrc(ssrc-1)) != NULL){
          //      fprintf(stderr,"forward spectrum: ws=%p\n",sp->ws);

          // newell 12/1/2024, 19:07:31
          // is it kosher to call this here? It made some of the stat values
          // update more often, so I hacked it in.
          decode_radio_status(&Frontend,&Channel,buffer+1,rx_length-1);

          struct rtp_header rtp;
          memset(&rtp,0,sizeof(rtp));
          rtp.type = 0x7F; // spectrum data
          rtp.version = RTP_VERS;
          rtp.ssrc = sp->ssrc;
          rtp.marker = true; // Start with marker bit on to reset playout buffer
          rtp.seq = rtp_seq++;
          uint8_t *bp=(uint8_t *)hton_rtp((char *)output_buffer,&rtp);

          uint32_t *ip=(uint32_t*)bp;
          *ip++=htonl(sp->bins);
          *ip++=htonl(sp->center_frequency);
          *ip++=htonl(sp->frequency);
          *ip++=htonl(sp->bin_width);

          // newell 12/1/2024, 19:04:37
          // Should this be TLV encoding like the radiod RTP streams?
          // Dealing with endian and zero suppression in javascript
          // looked painful, so I went quick-n-dirty here
          memcpy((void*)ip,&Frontend.samprate,4); ip++;
          memcpy((void*)ip,&Frontend.rf_agc,4); ip++;
          memcpy((void*)ip,&Frontend.samples,8); ip+=2;
          memcpy((void*)ip,&Frontend.overranges,8); ip+=2;
          memcpy((void*)ip,&Frontend.samp_since_over,8); ip+=2;
          memcpy((void*)ip,&Frontend.timestamp,8); ip+=2;
          memcpy((void*)ip,&Channel.status.blocks_since_poll,8); ip+=2;
          memcpy((void*)ip,&Frontend.rf_atten,4); ip++;
          memcpy((void*)ip,&Frontend.rf_gain,4); ip++;
          memcpy((void*)ip,&Frontend.rf_level_cal,4); ip++;
          memcpy((void*)ip,&sp->if_power,4); ip++;
          memcpy((void*)ip,&sp->noise_density_audio,4); ip++;
          memcpy((void*)ip,&sp->zoom_index,4); ip++;
          memcpy((void*)ip,&bin_precision_bytes,4); ip++;
          memcpy((void*)ip,&sp->bins_autorange_offset,4); ip++;
          memcpy((void*)ip,&sp->bins_autorange_gain,4); ip++;

          int header_size=(uint8_t*)ip-&output_buffer[0];
          int length=(PKTSIZE-header_size)/sizeof(float);
          int npower = extract_powers(powers,length,&time,&r_freq,&r_bin_bw,sp->ssrc+1,buffer+1,rx_length-1,sp);
          if(npower < 0){
            /* char filename[256]; */
            /* sprintf(filename,"%d_%d_%08X.bin",error_count,ssrc,sp->last_poll_tag); */
            /* FILE *f = fopen(filename,"w"); */
            /* if (f) { */
            /*   fwrite(buffer,rx_length,1,f); */
            /*   fclose(f); */
            /* } */
            pthread_mutex_unlock(&session_mutex);
            continue; // Invalid for some reason
          }
          /* ++ok_count; */
          /* if (!(ok_count % 100)){ */
          /*   char filename[256]; */
          /*   sprintf(filename,"%d_%d.bin",ok_count,ssrc); */
          /*   FILE *f = fopen(filename,"w"); */
          /*   if (f) { */
          /*     fwrite(buffer,rx_length,1,f); */
          /*     fclose(f); */
          /*   } */
          /* } */
          int size;
          switch(bin_precision_bytes) {
            default:
            case 4:
            {
              float *fp=(float*)ip;
              // below center
              for(int i=npower/2; i < npower; i++) {
                *fp++=(powers[i] == 0) ? -120.0 : 10*log10(powers[i]);
              }
              // above center
              for(int i=0; i < npower/2; i++) {
                *fp++=(powers[i] == 0) ? -120.0 : 10*log10(powers[i]);
              }
              size=(uint8_t*)fp-&output_buffer[0];
            }
            break;

            case 2:
            {
              int16_t *fp=(int16_t*)ip;
              // below center
              for(int i=npower/2; i < npower; i++) {
                powers[i] = (powers[i] == 0.0) ? -327.0 : 10.0 * log10(powers[i]);
                powers[i] = (powers[i] > 327.0) ? 327.0 : powers[i];
                powers[i] = (powers[i] < -327.0) ? -327.0 : powers[i];
                *fp++=powers[i] * 100.0;
              }
              // above center
              for(int i=0; i < npower/2; i++) {
                powers[i] = (powers[i] == 0.0) ? -327.0 : 10.0 * log10(powers[i]);
                powers[i] = (powers[i] > 327.0) ? 327.0 : powers[i];
                powers[i] = (powers[i] < -327.0) ? -327.0 : powers[i];
                *fp++=powers[i] * 100.0;
              }
              size=(uint8_t*)fp-&output_buffer[0];
            }
            break;

            case 1:
            {
              // 8 bit mode, so scale bin levels to fit 0-255
              bool rescale = false;
              if (sp->bins_min_db < sp->bins_autorange_offset){
                // at least one bin would be under range, so rescale
                rescale = true;
              }
              if (sp->bins_max_db > (sp->bins_autorange_offset + (255.0 * sp->bins_autorange_gain))){
                // at least one bin would be over range, so rescale
                rescale = true;
              }
              if ((sp->bins_max_db - sp->bins_min_db) < (0.5 * (255.0 * sp->bins_autorange_gain))){
                // all bins are using less than 50% of the current range
                if ((255.0 * sp->bins_autorange_gain) > 41){
                  // and the current range is >41 dB, so rescale to fit
                  rescale = true;
                }
              }

              if (rescale){
                // pick a floor that's below the weakest bin, rounded to a 10 dB increment
                sp->bins_autorange_offset = 10.0 * (int)((sp->bins_min_db / 10.0) - 1);

                // pick a scale factor above the hottest bin, also rounded to a 10 dB increment
                sp->bins_autorange_gain = ((10.0 * (int)((sp->bins_max_db / 10.0) + 1)) - sp->bins_autorange_offset) / 255.0;
                if (sp->bins_autorange_gain == 0)
                  sp->bins_autorange_gain = 1;

                //fprintf(stderr,"offset: %.2f dB, gain: %.2f db/increment min: %.2f dBm, max: %.2f dBm, range: %.2f db fs: %.2f dBm\n", sp->bins_autorange_offset, sp->bins_autorange_gain, sp->bins_min_db, sp->bins_max_db, sp->bins_max_db - sp->bins_min_db, sp->bins_autorange_offset + (255.0 * sp->bins_autorange_gain));
              }
              uint8_t *fp=(uint8_t*)ip;
              // below center
              for(int i=npower/2; i < npower; i++) {
                powers[i] = (powers[i] == 0.0) ? -127.0 : 10.0 * log10(powers[i]);
                *fp++ = ((powers[i] - sp->bins_autorange_offset) / sp->bins_autorange_gain);       // should be 0-255 now
              }
              // above center
              for(int i=0; i < npower/2; i++) {
                powers[i] = (powers[i] == 0.0) ? -127.0 : 10.0 * log10(powers[i]);
                *fp++ = ((powers[i] - sp->bins_autorange_offset) / sp->bins_autorange_gain);       // should be 0-255 now
              }
              size=(uint8_t*)fp-&output_buffer[0];
            }
            break;
          }

          // send the spectrum data to the client
          ws_send(sp,OWS_BINARY,output_buffer,size);
          pthread_mutex_unlock(&session_mutex);
        }
      } else {
        if((sp=find_session_from_ssrc(ssrc)) != NULL){
          decode_radio_status(&Frontend,&Channel,buffer+1,rx_length-1);
          float n0 = 0.0;
          if (0 == extract_noise(&n0,buffer+1,rx_length-1,sp)){
            sp->noise_density_audio = n0;
          }
          // check to see if the preset matches our request
          if (strncmp(Channel.preset,sp->requested_preset,sizeof(sp->requested_preset))) {
            if (verbose)
              fprintf(stderr,"SSRC %u requested preset %s, but poll returned preset %s, retry preset\n",sp->ssrc,sp->requested_preset,Channel.preset);
            control_set_mode(sp,sp->requested_preset);
          }
          // verify tuned frequency is correct, too
          if (Channel.tune.freq != sp->frequency){
            if (verbose)
              fprintf(stderr,"SSRC %u requested freq %.3f kHz, but poll returned %.3f kHz, retrying...\n",
                      sp->ssrc,
                      0.001 * sp->frequency,
                      Channel.tune.freq * 0.001);
            char f[128];
            sprintf(f,"%.3f",0.001 * sp->frequency);
            control_set_frequency(sp,f);
          }
          pthread_mutex_lock(&output_dest_socket_mutex);
          if(Channel.output.dest_socket.sa_family != 0)
            pthread_cond_broadcast(&output_dest_socket_cond);
          pthread_mutex_unlock(&output_dest_socket_mutex);
          struct rtp_header rtp;
          memset(&rtp,0,sizeof(rtp));
          rtp.type = 0x7E; // radio data
          rtp.version = RTP_VERS;
          rtp.ssrc = sp->ssrc;
          rtp.marker = true; // Start with marker bit on to reset playout buffer
          rtp.seq = rtp_seq++; // ??????
          uint8_t *bp=(uint8_t *)hton_rtp((char *)output_buffer,&rtp);
          //int header_size=bp-&output_buffer[0];
          //int length=(PKTSIZE-header_size)/sizeof(float);
          encode_float(&bp,BASEBAND_POWER,Channel.sig.bb_power);
          encode_float(&bp,LOW_EDGE,Channel.filter.min_IF);
          encode_float(&bp,HIGH_EDGE,Channel.filter.max_IF);
          if (!sp->once) {
            sp->once = true;
            if (description_override)
              encode_string(&bp,DESCRIPTION,description_override,strlen(description_override));
            else
              encode_string(&bp,DESCRIPTION,Frontend.description,strlen(Frontend.description));
          }
          int size=(uint8_t*)bp-&output_buffer[0];
          ws_send(sp,OWS_BINARY,output_buffer,size);
          pthread_mutex_unlock(&session_mutex);
        }
      }
    } else if(rx_length > 2 && (enum pkt_type)buffer[0] == STATUS) {
fprintf(stderr,"%s: type=0x%02X\n",__FUNCTION__,buffer[0]);
    }
  }
//fprintf(stderr,"%s: EXIT\n",__FUNCTION__);
}
