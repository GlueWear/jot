::  Private notes and references to shared %notes entries.
/+  default-agent, server
|%
+$  card  card:agent:gall
+$  entries  (map @t [token=@t item=json])
+$  state-0  [%0 notes=entries]
--
^-  agent:gall
=|  state-0
=*  state  -
=<
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
    web   ~(. +> bowl)
::
++  on-init
  ^-  (quip card _this)
  [~[bind:web] this]
::
++  on-save  !>(state)
++  on-load
  |=  old=vase
  ^-  (quip card _this)
  [~[bind:web] this(state !<(state-0 old))]
::
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?.  ?=(%handle-http-request mark)  (on-poke:def mark vase)
  =+  !<([eyre-id=@ta =inbound-request:eyre] vase)
  ?>  |(!authenticated.inbound-request =(our src):bowl)
  =^  payload  notes  (respond:web inbound-request)
  =/  gifts  (give-simple-payload:app:server eyre-id payload)
  ?.  =(204 status-code.response-header.payload)  [gifts this]
  [[[%give %fact ~[/changes] json+!>(`json`~)] gifts] this]
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?:  ?=([%http-response @ ~] path)  `this
  ?:  =(/changes path)
    ?>  =(our src):bowl
    `this
  (on-watch:def path)
::
++  on-arvo
  |=  [=wire =sign-arvo]
  ^-  (quip card _this)
  ?.  ?=([%eyre %bound *] sign-arvo)  (on-arvo:def wire sign-arvo)
  ~?  !accepted.sign-arvo  [dap.bowl 'bind rejected' binding.sign-arvo]
  `this
::
++  on-leave  on-leave:def
++  on-peek   on-peek:def
++  on-agent  on-agent:def
++  on-fail   on-fail:def
--
::
|_  =bowl:gall
++  bind
  ^-  card
  [%pass /eyre/connect %arvo %e %connect [~ /apps/jot] %jot]
::
++  respond
  |=  req=inbound-request:eyre
  ^-  [simple-payload:http entries]
  ?.  authenticated.req
    [(login-redirect:gen:server request.req) notes]
  =/  line  (parse-request-line:server url.request.req)
  ?:  ?=([%apps %jot %data @ @ @ ~] site.line)
    (write request.req t.t.t.site.line)
  ?.  ?=(%'GET' method.request.req)  [[[405 ~] ~] notes]
  [(serve line) notes]
::
++  write
  |=  [req=request:http rest=(list @t)]
  ^-  [simple-payload:http entries]
  ?.  ?=(%'POST' method.req)  [[[405 ~] ~] notes]
  ?.  =(`'application/json' (get-header:http 'content-type' header-list.req))
    [[[415 ~] ~] notes]
  ?~  body.req  [[[400 ~] ~] notes]
  ?~  data=(de:json:html q.u.body.req)  [[[400 ~] ~] notes]
  ?.  ?=([@ @ @ ~] rest)  [[[400 ~] ~] notes]
  ?.  ?=(?(~ [%o *]) u.data)  [[[400 ~] ~] notes]
  =+  [key=i.rest old=i.t.rest new=i.t.t.rest]
  =/  prior  (~(get by notes) key)
  ::  Idempotent retry after a lost acknowledgement, never a blind overwrite.
  =/  token  ?~(prior 'new' token.u.prior)
  ?:  =(token new)  [[[204 ~] ~] notes]
  ?.  =(token old)  [[[409 ~] ~] notes]
  :-  [[204 ~] ~]
  ?~  u.data  (~(del by notes) key)
  (~(put by notes) key [new u.data])
::
++  serve
  |=  line=request-line:server
  ^-  simple-payload:http
  ?:  =([~ /apps/jot/data] [ext.line site.line])
    =/  obj=json
      %-  pairs:enjs:format
      %+  turn  ~(tap by notes)
      |=  [key=@t token=@t item=json]
      ^-  [@t json]
      [key [%a ~[[%s token] item]]]
    :_  `(json-to-octs:server obj)
    [200 ['content-type' 'application/json'] ['cache-control' 'no-store'] ~]
  =/  root  &(?=(~ ext.line) |(=(/apps/jot site.line) =(~[%apps %jot %$] site.line)))
  ?.  |(root ?=(^ ext.line))  not-found:gen:server
  =/  file=path
    ?:  root  /index/html
    (weld (slag 2 site.line) (drop ext.line))
  =/  base=path
    /(scot %p our.bowl)/[q.byk.bowl]/(scot %da now.bowl)/web
  =/  full  (weld base file)
  ?.  .^(? %cu full)  not-found:gen:server
  :_  `(as-octs:mimes:html .^(@ %cx full))
  :-  200
  :~  ['content-type' (content-type (fall ext.line %html))]
      ['x-content-type-options' 'nosniff']
      ['referrer-policy' 'no-referrer']
      ['cache-control' 'no-store']
  ==
::
++  content-type
  |=  ext=@ta
  ^-  @t
  ?+  ext  'application/octet-stream'
    %html  'text/html; charset=utf-8'
    %css   'text/css; charset=utf-8'
    %js    'text/javascript; charset=utf-8'
    %svg   'image/svg+xml'
  ==
--
