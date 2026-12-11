using System;
class SetupStateTest {
 static void Assert(bool x) { if(!x) throw new Exception("setup state regression"); }
 static int Main() {
  var s = new SetupState(); int notes = 0;
  for(int i=0;i<75;i++) if(s.RecordError(1926)) notes++;
  Assert(notes==1 && s.FirstError==1926 && s.CancelRequested);
  Assert(s.Reply(0x0a000000)==2); // cancel at the next progress callback
  Assert(s.Reply(0x01000000)==1); // no internal error message UI
  s.RequestClose(); Assert(!s.RecordError(1603));
  var warnings = new SetupState(); Assert(!warnings.Observe(0x02000000, 1910)); Assert(warnings.Observe(0x02000000, 1926)); Assert(!warnings.Observe(0x01000000, 1926));
  var closed = new SetupState(); closed.RequestClose(); Assert(!closed.RecordError(1926));
  var success=new SetupState(); Assert(!success.CancelRequested && success.Reply(0x0a000000)==0);
  Console.WriteLine("Repeated errors, close-before-error and success policies passed"); return 0;
 }
}
