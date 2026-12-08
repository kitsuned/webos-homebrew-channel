typedef struct LSHandle LSHandle;
typedef struct LSMessage LSMessage;
typedef int (*Callback)(LSHandle *, LSMessage *, void *);
typedef struct { const char *name; Callback function; int flags; } Method;
extern int LSRegister(const char *, LSHandle **, void *);
extern int LSRegisterCategory(LSHandle *, const char *, Method *, void *, void *, void *);
extern int LSGmainAttach(LSHandle *, void *, void *);
extern int LSMessageReply(LSHandle *, LSMessage *, const char *, void *);
extern const char *LSMessageGetPayload(LSMessage *);
extern int LSCallOneReply(LSHandle *, const char *, const char *, Callback, void *, void *, void *);
extern void *g_main_loop_new(void *, int);
extern void g_main_loop_run(void *);
extern unsigned g_timeout_add(unsigned, int (*)(void *), void *);
extern int snprintf(char *, unsigned, const char *, ...);
extern unsigned getuid(void);
extern int write(int, const void *, unsigned);
static const char *last = "null";
static int result(LSHandle *handle, LSMessage *message, void *context) {
 (void)handle; (void)context;
 extern char *strdup(const char *);
 last = strdup(LSMessageGetPayload(message));
 char log[4096];
 int length = snprintf(log,sizeof(log),"{\"uid\":%u,\"probeReply\":%s}\n",getuid(),last);
 write(1,log,(unsigned)length);
 return 1;
}
static int status(LSHandle *handle, LSMessage *message, void *context) {
 (void)context;
 char json[4096];
 snprintf(json, sizeof(json), "{\"returnValue\":true,\"uid\":%u,\"probeReply\":%s}", getuid(), last);
 return LSMessageReply(handle,message,json,0);
}
static int query(void *context) {
 LSCallOneReply(context,"luna://com.kitsuned.rolegennative.service/status","{}",result,0,0,0);
 return 0;
}
int main(void) {
 LSHandle *handle = 0;
 void *loop = g_main_loop_new(0,0);
 if (!LSRegister(PROBE_NAME,&handle,0)) return 21;
 Method methods[] = {{"status", status, 1}, {0,0,0}};
 if (!LSRegisterCategory(handle,"/",methods,0,0,0)) return 22;
 if (!LSGmainAttach(handle,loop,0)) return 23;
 g_timeout_add(50,query,handle);
 g_main_loop_run(loop);
 return 0;
}
